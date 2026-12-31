import net from 'node:net';
import { LiveDetectionsPacket, TelemetryData } from '../shared/types.ts';

/**
 * Zero-dependency pure-C POSIX TCP MQTT 3.1.1 broker (QoS 0, no auth, :1883).
 * Cross-compiles cleanly with riscv64-unknown-linux-musl-gcc for Milk-V Duo S.
 */
export const DUOS_MQTTD_SOURCE_C = `/*
 * duos_mqttd — Ultra-lightweight POSIX MQTT 3.1.1 Broker for Milk-V Duo S
 * Features: TCP :1883, QoS 0 pub/sub, +/# wildcard matching, no auth, SIGTERM clean exit.
 */
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <string.h>
#include <unistd.h>
#include <errno.h>
#include <signal.h>
#include <fcntl.h>
#include <sys/types.h>
#include <sys/socket.h>
#include <sys/select.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <arpa/inet.h>

#define MAX_CLIENTS     16
#define MAX_SUBS        8
#define TOPIC_MAX       128
#define RX_BUF_SIZE     8192

typedef struct {
    int fd;
    uint8_t buf[RX_BUF_SIZE];
    size_t buf_len;
    char subs[MAX_SUBS][TOPIC_MAX];
    int sub_count;
} mqtt_client_t;

static volatile sig_atomic_t g_running = 1;
static mqtt_client_t g_clients[MAX_CLIENTS];

static void handle_sig(int sig) {
    (void)sig;
    g_running = 0;
}

static void client_reset(mqtt_client_t *c) {
    if (c->fd >= 0) {
        close(c->fd);
    }
    c->fd = -1;
    c->buf_len = 0;
    c->sub_count = 0;
    memset(c->subs, 0, sizeof(c->subs));
}

static int send_all(int fd, const uint8_t *data, size_t len) {
    size_t off = 0;
    while (off < len) {
        ssize_t n = send(fd, data + off, len - off, MSG_NOSIGNAL);
        if (n <= 0) {
            if (n < 0 && errno == EINTR) continue;
            return -1;
        }
        off += (size_t)n;
    }
    return 0;
}

static int encode_rem_len(uint8_t *out, size_t len) {
    int n = 0;
    do {
        uint8_t b = (uint8_t)(len % 128U);
        len /= 128U;
        if (len > 0) b |= 0x80U;
        out[n++] = b;
    } while (len > 0 && n < 4);
    return n;
}

static int topic_match(const char *filter, const char *topic) {
    if (!filter || !topic) return 0;
    const char *f = filter;
    const char *t = topic;
    while (*f && *t) {
        if (*f == '#') return 1;
        if (*f == '+') {
            while (*t && *t != '/') t++;
            f++;
        } else if (*f == *t) {
            f++;
            t++;
        } else {
            return 0;
        }
    }
    if (*f == '#') return 1;
    if (*f == '/' && f[1] == '#' && f[2] == '\\0') return 1;
    return (*f == '\\0' && *t == '\\0');
}

static void forward_publish(const char *topic, const uint8_t *payload, size_t plen) {
    size_t tlen = strlen(topic);
    size_t rem = 2 + tlen + plen;
    uint8_t hdr[5];
    hdr[0] = 0x30;
    int hlen = 1 + encode_rem_len(hdr + 1, rem);
    uint8_t tl[2] = { (uint8_t)((tlen >> 8) & 0xFF), (uint8_t)(tlen & 0xFF) };

    for (int i = 0; i < MAX_CLIENTS; i++) {
        mqtt_client_t *c = &g_clients[i];
        if (c->fd < 0 || c->sub_count == 0) continue;
        int matched = 0;
        for (int s = 0; s < c->sub_count; s++) {
            if (topic_match(c->subs[s], topic)) {
                matched = 1;
                break;
            }
        }
        if (!matched) continue;
        if (send_all(c->fd, hdr, (size_t)hlen) < 0 ||
            send_all(c->fd, tl, 2) < 0 ||
            send_all(c->fd, (const uint8_t *)topic, tlen) < 0 ||
            (plen > 0 && send_all(c->fd, payload, plen) < 0)) {
            client_reset(c);
        }
    }
}

static int process_packet(mqtt_client_t *c, uint8_t type_flags, const uint8_t *body, size_t body_len) {
    uint8_t ptype = type_flags & 0xF0;

    if (ptype == 0x10) { /* CONNECT */
        uint8_t connack[4] = { 0x20, 0x02, 0x00, 0x00 };
        return send_all(c->fd, connack, 4);
    }

    if (ptype == 0x30) { /* PUBLISH */
        uint8_t qos = (type_flags >> 1) & 0x03;
        if (body_len < 2) return -1;
        size_t tlen = ((size_t)body[0] << 8) | (size_t)body[1];
        size_t pos = 2;
        if (pos + tlen > body_len || tlen >= TOPIC_MAX) return -1;
        char topic[TOPIC_MAX];
        memcpy(topic, body + pos, tlen);
        topic[tlen] = '\\0';
        pos += tlen;
        if (qos > 0) {
            if (pos + 2 > body_len) return -1;
            uint8_t pid0 = body[pos], pid1 = body[pos + 1];
            pos += 2;
            if (qos == 1) {
                uint8_t puback[4] = { 0x40, 0x02, pid0, pid1 };
                if (send_all(c->fd, puback, 4) < 0) return -1;
            }
        }
        forward_publish(topic, body + pos, body_len - pos);
        return 0;
    }

    if (ptype == 0x80) { /* SUBSCRIBE */
        if (body_len < 4) return -1;
        uint8_t pid0 = body[0], pid1 = body[1];
        size_t pos = 2;
        uint8_t codes[MAX_SUBS];
        int ncodes = 0;
        while (pos + 2 <= body_len && ncodes < MAX_SUBS) {
            size_t tlen = ((size_t)body[pos] << 8) | (size_t)body[pos + 1];
            pos += 2;
            if (pos + tlen + 1 > body_len) break;
            if (tlen > 0 && tlen < TOPIC_MAX) {
                char filter[TOPIC_MAX];
                memcpy(filter, body + pos, tlen);
                filter[tlen] = '\\0';
                int exists = 0;
                for (int s = 0; s < c->sub_count; s++) {
                    if (strcmp(c->subs[s], filter) == 0) { exists = 1; break; }
                }
                if (!exists && c->sub_count < MAX_SUBS) {
                    memcpy(c->subs[c->sub_count], filter, tlen);
                    c->subs[c->sub_count][tlen] = '\\0';
                    c->sub_count++;
                }
            }
            pos += tlen + 1; /* skip requested QoS */
            codes[ncodes++] = 0x00; /* grant QoS 0 */
        }
        uint8_t ack[4 + MAX_SUBS];
        ack[0] = 0x90;
        ack[1] = (uint8_t)(2 + ncodes);
        ack[2] = pid0;
        ack[3] = pid1;
        if (ncodes > 0) memcpy(ack + 4, codes, (size_t)ncodes);
        return send_all(c->fd, ack, (size_t)(4 + ncodes));
    }

    if (ptype == 0xA0) { /* UNSUBSCRIBE */
        if (body_len < 2) return -1;
        uint8_t ack[4] = { 0xB0, 0x02, body[0], body[1] };
        return send_all(c->fd, ack, 4);
    }

    if (ptype == 0xC0) { /* PINGREQ */
        uint8_t resp[2] = { 0xD0, 0x00 };
        return send_all(c->fd, resp, 2);
    }

    if (ptype == 0xE0) { /* DISCONNECT */
        return -1;
    }

    return 0;
}

static void drain_client_buffer(mqtt_client_t *c) {
    while (c->fd >= 0 && c->buf_len >= 2) {
        size_t idx = 1;
        size_t rem = 0;
        size_t mult = 1;
        int complete_hdr = 0;
        while (idx < c->buf_len && idx <= 4) {
            uint8_t b = c->buf[idx++];
            rem += (size_t)(b & 0x7F) * mult;
            if ((b & 0x80) == 0) {
                complete_hdr = 1;
                break;
            }
            mult *= 128;
        }
        if (!complete_hdr) {
            if (idx > 4) client_reset(c);
            break;
        }
        size_t pkt_len = idx + rem;
        if (pkt_len > RX_BUF_SIZE) {
            client_reset(c);
            break;
        }
        if (c->buf_len < pkt_len) break;

        uint8_t type_flags = c->buf[0];
        if (process_packet(c, type_flags, c->buf + idx, rem) < 0) {
            client_reset(c);
            break;
        }
        if (c->buf_len > pkt_len) {
            memmove(c->buf, c->buf + pkt_len, c->buf_len - pkt_len);
        }
        c->buf_len -= pkt_len;
    }
}

int main(int argc, char **argv) {
    int port = 1883;
    if (argc > 1) {
        int p = atoi(argv[1]);
        if (p > 0 && p < 65536) port = p;
    }

    signal(SIGINT, handle_sig);
    signal(SIGTERM, handle_sig);
    signal(SIGPIPE, SIG_IGN);

    for (int i = 0; i < MAX_CLIENTS; i++) {
        g_clients[i].fd = -1;
        g_clients[i].buf_len = 0;
        g_clients[i].sub_count = 0;
    }

    int listen_fd = socket(AF_INET, SOCK_STREAM, 0);
    if (listen_fd < 0) {
        perror("socket");
        return 1;
    }
    int opt = 1;
    setsockopt(listen_fd, SOL_SOCKET, SO_REUSEADDR, &opt, sizeof(opt));

    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_ANY);
    addr.sin_port = htons((uint16_t)port);

    if (bind(listen_fd, (struct sockaddr *)&addr, sizeof(addr)) < 0) {
        perror("bind");
        close(listen_fd);
        return 1;
    }
    if (listen(listen_fd, 16) < 0) {
        perror("listen");
        close(listen_fd);
        return 1;
    }

    printf("[duos_mqttd] Listening on 0.0.0.0:%d (MQTT 3.1.1, QoS 0, no-auth)\\n", port);
    fflush(stdout);

    while (g_running) {
        fd_set rfds;
        FD_ZERO(&rfds);
        FD_SET(listen_fd, &rfds);
        int max_fd = listen_fd;
        for (int i = 0; i < MAX_CLIENTS; i++) {
            if (g_clients[i].fd >= 0) {
                FD_SET(g_clients[i].fd, &rfds);
                if (g_clients[i].fd > max_fd) max_fd = g_clients[i].fd;
            }
        }
        struct timeval tv = { .tv_sec = 0, .tv_usec = 250000 };
        int ret = select(max_fd + 1, &rfds, NULL, NULL, &tv);
        if (ret <= 0) continue;

        if (FD_ISSET(listen_fd, &rfds)) {
            struct sockaddr_in caddr;
            socklen_t clen = sizeof(caddr);
            int cfd = accept(listen_fd, (struct sockaddr *)&caddr, &clen);
            if (cfd >= 0) {
                int nodelay = 1;
                setsockopt(cfd, IPPROTO_TCP, TCP_NODELAY, &nodelay, sizeof(nodelay));
                int slot = -1;
                for (int i = 0; i < MAX_CLIENTS; i++) {
                    if (g_clients[i].fd < 0) { slot = i; break; }
                }
                if (slot >= 0) {
                    g_clients[slot].fd = cfd;
                    g_clients[slot].buf_len = 0;
                    g_clients[slot].sub_count = 0;
                } else {
                    close(cfd);
                }
            }
        }

        for (int i = 0; i < MAX_CLIENTS; i++) {
            mqtt_client_t *c = &g_clients[i];
            if (c->fd >= 0 && FD_ISSET(c->fd, &rfds)) {
                size_t avail = RX_BUF_SIZE - c->buf_len;
                if (avail == 0) {
                    client_reset(c);
                    continue;
                }
                ssize_t n = recv(c->fd, c->buf + c->buf_len, avail, 0);
                if (n <= 0) {
                    client_reset(c);
                    continue;
                }
                c->buf_len += (size_t)n;
                drain_client_buffer(c);
            }
        }
    }

    for (int i = 0; i < MAX_CLIENTS; i++) client_reset(&g_clients[i]);
    close(listen_fd);
    return 0;
}
`;

export const RUNNER_SCRIPT_SH = `#!/bin/sh
# DuoS Vision Studio — Board Runner & MQTT Lifecycle Service
export LD_LIBRARY_PATH="/mnt/system/lib:/mnt/system/usr/lib:/mnt/system/usr/lib/3rd"
RUNNER_DIR="/mnt/data/duos_runner"
APP_DIR="/mnt/data/duos_app"
APP_BIN="$APP_DIR/duos_vision_app.elf"
APP_PID_FILE="/tmp/duos_vision_app.pid"
APP_STUCK_FILE="/tmp/duos_vision_app.stuck"
APP_LOG="/tmp/duos_app.log"
MQTT_BIN="$RUNNER_DIR/duos_mqttd.elf"
MQTT_PID_FILE="/tmp/duos_mqttd.pid"
MQTT_LOG="/tmp/duos_mqttd.log"
MQTT_PORT="\${DUOS_MQTT_PORT:-1883}"

is_pid_alive() {
  [ -n "$1" ] && kill -0 "$1" 2>/dev/null
}

read_pid() {
  [ -f "$1" ] && tr -cd '0-9' < "$1" 2>/dev/null || true
}

STUCK_PID=""

app_pid_now() {
  _apid="$(read_pid "$APP_PID_FILE")"
  if ! is_pid_alive "$_apid"; then
    _apid="$(pidof duos_vision_app.elf 2>/dev/null | awk '{print $1}' || true)"
  fi
  printf '%s' "$_apid"
}

mqtt_pid_now() {
  _mpid="$(read_pid "$MQTT_PID_FILE")"
  if ! is_pid_alive "$_mpid"; then
    _mpid="$(pidof duos_mqttd.elf 2>/dev/null | awk '{print $1}' || true)"
  fi
  printf '%s' "$_mpid"
}

# Single source of truth for status. app_stuck=true when the previous app
# instance survived SIGKILL (kernel-stuck), meaning the binary is busy on
# /mnt/data (exFAT) and a board REBOOT is required before re-deploy/restart.
# The marker persists across invocations via $APP_STUCK_FILE.
status_json() {
  apid="$(app_pid_now)"
  mpid="$(mqtt_pid_now)"
  arun="false"; [ -n "$apid" ] && is_pid_alive "$apid" && arun="true" || apid="0"
  mrun="false"; [ -n "$mpid" ] && is_pid_alive "$mpid" && mrun="true" || mpid="0"
  stuck="false"
  if [ -s "$APP_STUCK_FILE" ]; then
    spid="$(tr -cd '0-9' < "$APP_STUCK_FILE")"
    if [ -n "$spid" ] && is_pid_alive "$spid"; then
      stuck="true"
    else
      rm -f "$APP_STUCK_FILE"
    fi
  fi
  printf '{"app_running":%s,"app_pid":%s,"mqtt_running":%s,"mqtt_pid":%s,"app_stuck":%s}\\n' "$arun" "$apid" "$mrun" "$mpid" "$stuck"
}

mqtt_start() {
  mpid="$(read_pid "$MQTT_PID_FILE")"
  if is_pid_alive "$mpid"; then
    echo "[OK] duos_mqttd already running (pid=$mpid)"
    return 0
  fi
  if [ ! -x "$MQTT_BIN" ]; then
    echo "[ERROR] Missing executable $MQTT_BIN" >&2
    return 1
  fi
  nohup "$MQTT_BIN" "$MQTT_PORT" >"$MQTT_LOG" 2>&1 </dev/null &
  echo $! > "$MQTT_PID_FILE"
  sleep 1
  mpid="$(read_pid "$MQTT_PID_FILE")"
  if is_pid_alive "$mpid"; then
    echo "[OK] duos_mqttd started on :$MQTT_PORT (pid=$mpid)"
    return 0
  fi
  echo "[ERROR] duos_mqttd failed to start; see $MQTT_LOG" >&2
  return 1
}

mqtt_stop() {
  mpid="$(read_pid "$MQTT_PID_FILE")"
  if is_pid_alive "$mpid"; then
    kill -TERM "$mpid" 2>/dev/null || true
    i=0
    while [ "$i" -lt 20 ]; do
      is_pid_alive "$mpid" || break
      sleep 0.1 2>/dev/null || sleep 1
      i=$((i + 1))
    done
    is_pid_alive "$mpid" && kill -KILL "$mpid" 2>/dev/null || true
  fi
  killall -TERM duos_mqttd.elf 2>/dev/null || true
  rm -f "$MQTT_PID_FILE"
  echo "[OK] duos_mqttd stopped"
}

app_stop() {
  apid="$(app_pid_now)"
  rm -f "$APP_STUCK_FILE"
  if is_pid_alive "$apid"; then
    # Never send SIGTERM (triggers full cleanup_pipeline -> SG2000 double-release).
    # Try SIGUSR1 first: new binaries release ONLY VENC Chn 0 and call _exit(0)
    # so cvi_venc does not stay stale ("mod(VENC) job init fail, already inited").
    # Older binaries without a handler use default SIGUSR1 termination safely.
    echo "[INFO] Stopping duos_vision_app.elf (pid=$apid) with SIGUSR1 (VENC-only release)..."
    kill -USR1 "$apid" 2>/dev/null || true
    i=0
    while [ "$i" -lt 25 ]; do
      is_pid_alive "$apid" || break
      if sleep 0.1 2>/dev/null; then
        i=$((i + 1))
      else
        sleep 1
        i=$((i + 10))
      fi
    done
    if is_pid_alive "$apid"; then
      echo "[WARN] duos_vision_app.elf (pid=$apid) still alive after SIGUSR1; falling back to SIGKILL..."
      kill -KILL "$apid" 2>/dev/null || true
      i=0
      while [ "$i" -lt 20 ]; do
        is_pid_alive "$apid" || break
        if sleep 0.1 2>/dev/null; then
          i=$((i + 1))
        else
          sleep 1
          i=$((i + 10))
        fi
      done
    fi
    if is_pid_alive "$apid"; then
      # Survived SIGKILL: already kernel-stuck (stale binary busy on /mnt/data).
      echo "$apid" > "$APP_STUCK_FILE"
      echo "[FATAL] duos_vision_app.elf (pid=$apid) survived SIGKILL - kernel-stuck. REBOOT the board, then retry." >&2
    fi
  fi
  # Clean up any stray instances safely (SIGUSR1 -> brief wait -> SIGKILL)
  strays="$(pidof duos_vision_app.elf 2>/dev/null || true)"
  if [ -n "$strays" ]; then
    kill -USR1 $strays 2>/dev/null || true
    sleep 1
    killall -KILL duos_vision_app.elf 2>/dev/null || true
  fi
  rm -f "$APP_PID_FILE"
  if [ -s "$APP_STUCK_FILE" ]; then
    status_json
    exit 7
  fi
  echo "[OK] App stopped"
  return 0
}

app_start() {
  mqtt_start || true
  app_stop || { status_json; return 7; }
  if [ ! -x "$APP_BIN" ]; then
    echo "[ERROR] Missing executable $APP_BIN" >&2
    status_json
    return 1
  fi
  if [ -f "$APP_DIR/pinmux_setup.sh" ]; then
    sh "$APP_DIR/pinmux_setup.sh" >>"$APP_LOG" 2>&1 || true
  fi
  DUOS_MQTT_HOST="127.0.0.1" DUOS_MQTT_PORT="$MQTT_PORT" nohup "$APP_BIN" >"$APP_LOG" 2>&1 </dev/null &
  echo $! > "$APP_PID_FILE"
  sleep 2
  apid="$(app_pid_now)"
  if is_pid_alive "$apid"; then
    echo "[OK] duos_vision_app.elf running (pid=$apid)"
    status_json
    return 0
  fi
  echo "[ERROR] duos_vision_app.elf exited early; tail $APP_LOG:" >&2
  tail -n 20 "$APP_LOG" >&2 2>/dev/null || true
  status_json
  return 1
}

app_status() {
  status_json
}

case "\${1:-status}" in
  mqtt-start) mqtt_start ;;
  mqtt-stop) mqtt_stop ;;
  start) app_start ;;
  stop) app_stop ;;
  restart) app_stop; app_start ;;
  status) app_status ;;
  *) echo "Usage: $0 {start|stop|restart|status|mqtt-start|mqtt-stop}" >&2; exit 1 ;;
esac
`;

export const INIT_SCRIPT_SH = `#!/bin/sh
### BEGIN INIT INFO
# Provides:          duos_runner
# Required-Start:    $network
# Default-Start:     2 3 4 5
# Default-Stop:      0 1 6
# Short-Description: DuoS Vision Studio MQTT broker & runner
### END INIT INFO

RUNNER="/mnt/data/duos_runner/runner.sh"
case "$1" in
  start)
    [ -x "$RUNNER" ] && "$RUNNER" mqtt-start
    ;;
  stop)
    [ -x "$RUNNER" ] && "$RUNNER" stop && "$RUNNER" mqtt-stop
    ;;
  restart)
    [ -x "$RUNNER" ] && "$RUNNER" stop && "$RUNNER" mqtt-stop && "$RUNNER" mqtt-start
    ;;
  *)
    echo "Usage: $0 {start|stop|restart}"
    exit 1
    ;;
esac
exit 0
`;

function encodeRemLen(len: number): Buffer {
  const bytes: number[] = [];
  let x = len;
  do {
    let encoded = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) encoded |= 0x80;
    bytes.push(encoded);
  } while (x > 0 && bytes.length < 4);
  return Buffer.from(bytes);
}

function encodeString(str: string): Buffer {
  const b = Buffer.from(str, 'utf8');
  const len = Buffer.alloc(2);
  len.writeUInt16BE(b.length, 0);
  return Buffer.concat([len, b]);
}

export interface BoardMqttCallbacks {
  onTelemetry?: (data: Partial<TelemetryData>) => void;
  onDetections?: (data: LiveDetectionsPacket) => void;
  onStatus?: (connected: boolean, host: string, port: number) => void;
  onLog?: (level: 'info' | 'warn' | 'error' | 'ok', message: string) => void;
}

/**
 * Lightweight zero-dependency Node.js TCP MQTT 3.1.1 client for Milk-V Duo S.
 */
export class BoardMqttBridge {
  private socket: net.Socket | null = null;
  private rxBuf: Buffer = Buffer.alloc(0);
  private reconnectTimer: NodeJS.Timeout | null = null;
  private pingTimer: NodeJS.Timeout | null = null;
  private host = '';
  private port = 1883;
  private active = false;
  private connected = false;
  private packetId = 1;
  private callbacks: BoardMqttCallbacks;

  constructor(callbacks: BoardMqttCallbacks) {
    this.callbacks = callbacks;
  }

  isConnected(): boolean {
    return this.connected;
  }

  getTarget(): { host: string; port: number; active: boolean; connected: boolean } {
    return {
      host: this.host,
      port: this.port,
      active: this.active,
      connected: this.connected,
    };
  }

  connect(host: string, port = 1883): void {
    const cleanHost = host.trim();
    const cleanPort = Math.max(1, Math.min(65535, Math.floor(port)));
    if (this.active && this.host === cleanHost && this.port === cleanPort && this.connected) {
      return;
    }
    this.disconnect();
    this.host = cleanHost;
    this.port = cleanPort;
    this.active = true;
    this.openSocket();
  }

  disconnect(): void {
    this.active = false;
    this.connected = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.destroy();
      this.socket = null;
    }
    this.rxBuf = Buffer.alloc(0);
    this.callbacks.onStatus?.(false, this.host, this.port);
  }

  publish(topic: string, payloadObj: unknown): boolean {
    if (!this.socket || !this.connected) return false;
    const payloadStr = typeof payloadObj === 'string' ? payloadObj : JSON.stringify(payloadObj);
    const topicBuf = encodeString(topic);
    const payloadBuf = Buffer.from(payloadStr, 'utf8');
    const remLen = encodeRemLen(topicBuf.length + payloadBuf.length);
    const pkt = Buffer.concat([Buffer.from([0x30]), remLen, topicBuf, payloadBuf]);
    try {
      this.socket.write(pkt);
      return true;
    } catch {
      return false;
    }
  }

  private openSocket(): void {
    if (!this.active || !this.host) return;
    const sock = new net.Socket();
    this.socket = sock;
    this.rxBuf = Buffer.alloc(0);
    sock.setTimeout(10000);
    sock.connect(this.port, this.host);

    sock.on('connect', () => {
      sock.setTimeout(0);
      sock.setNoDelay(true);
      const clientId = `duos-studio-${process.pid}`;
      const vh = Buffer.from([
        0x00, 0x04, 0x4d, 0x51, 0x54, 0x54, // "MQTT"
        0x04, // 3.1.1
        0x02, // Clean session, no auth
        0x00, 30, // Keep alive 30s
      ]);
      const cidBuf = encodeString(clientId);
      const remLen = encodeRemLen(vh.length + cidBuf.length);
      sock.write(Buffer.concat([Buffer.from([0x10]), remLen, vh, cidBuf]));
    });

    sock.on('data', (chunk: Buffer) => {
      this.rxBuf = Buffer.concat([this.rxBuf, chunk]);
      this.drainBuffer();
    });

    sock.on('timeout', () => {
      sock.destroy();
    });

    sock.on('error', () => {
      // Handled by 'close'
    });

    sock.on('close', () => {
      const wasConnected = this.connected;
      this.connected = false;
      if (this.pingTimer) {
        clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
      if (wasConnected) {
        this.callbacks.onStatus?.(false, this.host, this.port);
      }
      if (this.active) {
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          this.openSocket();
        }, 3000);
      }
    });
  }

  private sendSubscribe(topic: string): void {
    if (!this.socket) return;
    const pid = this.packetId++ & 0xffff || 1;
    const pidBuf = Buffer.alloc(2);
    pidBuf.writeUInt16BE(pid, 0);
    const topicBuf = encodeString(topic);
    const body = Buffer.concat([pidBuf, topicBuf, Buffer.from([0x00])]);
    const pkt = Buffer.concat([Buffer.from([0x82]), encodeRemLen(body.length), body]);
    this.socket.write(pkt);
  }

  private drainBuffer(): void {
    while (this.rxBuf.length >= 2) {
      let idx = 1;
      let rem = 0;
      let mult = 1;
      let headerDone = false;
      while (idx < this.rxBuf.length && idx <= 4) {
        const b = this.rxBuf[idx++];
        rem += (b & 0x7f) * mult;
        if ((b & 0x80) === 0) {
          headerDone = true;
          break;
        }
        mult *= 128;
      }
      if (!headerDone) {
        if (idx > 4) this.socket?.destroy();
        break;
      }
      const pktLen = idx + rem;
      if (this.rxBuf.length < pktLen) break;

      const typeFlags = this.rxBuf[0];
      const body = this.rxBuf.subarray(idx, pktLen);
      this.rxBuf = this.rxBuf.subarray(pktLen);
      this.handlePacket(typeFlags, body);
    }
  }

  private handlePacket(typeFlags: number, body: Buffer): void {
    const ptype = typeFlags & 0xf0;
    if (ptype === 0x20) {
      // CONNACK
      if (body.length >= 2 && body[1] === 0x00) {
        this.connected = true;
        this.sendSubscribe('duos/telemetry');
        this.sendSubscribe('duos/detections');
        if (this.pingTimer) clearInterval(this.pingTimer);
        this.pingTimer = setInterval(() => {
          if (this.socket && this.connected) {
            try {
              this.socket.write(Buffer.from([0xc0, 0x00]));
            } catch {
              this.socket.destroy();
            }
          }
        }, 15000);
        this.callbacks.onStatus?.(true, this.host, this.port);
        this.callbacks.onLog?.('ok', `MQTT bridge connected to ${this.host}:${this.port}`);
      }
      return;
    }

    if (ptype === 0x30) {
      // PUBLISH
      if (body.length < 2) return;
      const tlen = body.readUInt16BE(0);
      let pos = 2;
      if (pos + tlen > body.length) return;
      const topic = body.subarray(pos, pos + tlen).toString('utf8');
      pos += tlen;
      const qos = (typeFlags >> 1) & 0x03;
      if (qos > 0) pos += 2;
      if (pos > body.length) return;
      const raw = body.subarray(pos).toString('utf8');

      try {
        const json = JSON.parse(raw) as Record<string, unknown>;
        if (topic === 'duos/telemetry') {
          this.callbacks.onTelemetry?.({
            cpuBigCorePct: Number(json.cpu_pct ?? 0),
            tpuPct: Number(json.tpu_pct ?? 0),
            freertosPct: Number(json.freertos_pct ?? 0),
            mailboxOk: Boolean(json.mailbox_ok),
            memUsedMb: Number(json.mem_used_mb ?? 0),
            memTotalMb: Number(json.mem_total_mb ?? 0),
            tempC: Number(json.temp_c ?? 0),
            uptimeSec: Number(json.uptime_s ?? 0),
            load1m: Number(json.load_1m ?? 0),
            fps: Number(json.fps ?? 0),
            inferenceMs: Number(json.infer_ms ?? 0),
            detectionsCount: Number(json.det_count ?? 0),
            liveConf: typeof json.conf === 'number' ? json.conf : undefined,
            liveIou: typeof json.iou === 'number' ? json.iou : undefined,
            liveOsdMode: json.osd_mode === 'mqtt_only' ? 'mqtt_only' : 'direct_yuv',
            appPid: Number(json.pid ?? 0),
            appRunning: Boolean(json.app_running),
            mqttConnected: true,
            lastTelemetryAt: new Date().toISOString(),
          });
        } else if (topic === 'duos/detections') {
          const boxesRaw = Array.isArray(json.boxes) ? json.boxes : [];
          this.callbacks.onDetections?.({
            ts: Date.now(),
            frame: 0,
            model: 'tdl',
            fps: 0,
            srcW: Number(json.w ?? 1920),
            srcH: Number(json.h ?? 1080),
            boxes: boxesRaw.slice(0, 32).map((b: Record<string, unknown>, idx: number) => {
              const x1 = Number(b.x1 ?? b.x ?? 0);
              const y1 = Number(b.y1 ?? b.y ?? 0);
              const x2 = b.x2 !== undefined ? Number(b.x2) : x1 + Number(b.w ?? 0);
              const y2 = b.y2 !== undefined ? Number(b.y2) : y1 + Number(b.h ?? 0);
              return {
                id: idx,
                label: String(b.label ?? 'obj'),
                score: Number(b.score ?? 0),
                x: x1,
                y: y1,
                w: Math.max(0, x2 - x1),
                h: Math.max(0, y2 - y1),
              };
            }),
          });
        }
      } catch {
        // Ignore malformed payloads
      }
    }
  }
}
