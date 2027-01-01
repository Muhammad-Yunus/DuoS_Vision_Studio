import { PinCategory, PinDefinition } from './types.ts';

export const PIN_CATEGORY_META: Record<
  PinCategory,
  { label: string; shortLabel: string; color: string; bg: string }
> = {
  gpio: { label: 'Active GPIO', shortLabel: 'GPIO', color: '#16A34A', bg: '#DCFCE7' },
  comm: { label: 'Comm (SPI/I2C/UART)', shortLabel: 'Comm', color: '#2563EB', bg: '#DBEAFE' },
  adc: { label: 'Analog / ADC', shortLabel: 'ADC', color: '#D97706', bg: '#FEF3C7' },
  system: { label: 'System / Boot', shortLabel: 'System', color: '#7C3AED', bg: '#EDE9FE' },
  power: { label: 'Power / GND', shortLabel: 'Power', color: '#DC2626', bg: '#FEE2E2' },
};

// Milk-V Duo S (SG2000) J3 Header (Pins 1–26, top dual-row 2x13)
export const J3_PINS: PinDefinition[] = [
  { id: 'J3-1', header: 'J3', pinNumber: 1, name: '5V_SYS', defaultFunc: '5V_POWER', category: 'power', voltage: '5.0V', altFunctions: ['5V_POWER'], reserved: true, reservedReason: 'Main 5V power rail', physicalCol: 0, physicalRow: 0 },
  { id: 'J3-2', header: 'J3', pinNumber: 2, name: 'VSYS', defaultFunc: '5V_POWER', category: 'power', voltage: '5.0V', altFunctions: ['5V_POWER'], reserved: true, reservedReason: 'System input voltage rail', physicalCol: 0, physicalRow: 1 },
  { id: 'J3-3', header: 'J3', pinNumber: 3, name: 'GND', defaultFunc: 'GND', category: 'power', voltage: '0V', altFunctions: ['GND'], reserved: true, reservedReason: 'Ground reference', physicalCol: 1, physicalRow: 0 },
  { id: 'J3-4', header: 'J3', pinNumber: 4, name: '3V3_OUT', defaultFunc: '3V3_POWER', category: 'power', voltage: '3.3V', altFunctions: ['3V3_POWER'], reserved: true, reservedReason: 'Regulated 3.3V rail', physicalCol: 1, physicalRow: 1 },
  { id: 'J3-5', header: 'J3', pinNumber: 5, name: 'GP0 / I2C1_SDA', defaultFunc: 'I2C1_SDA', category: 'comm', altFunctions: ['GPIOA_28', 'I2C1_SDA', 'UART0_TX', 'PWM_10'], reserved: true, reservedReason: 'System console UART0_TX option', physicalCol: 2, physicalRow: 0 },
  { id: 'J3-6', header: 'J3', pinNumber: 6, name: 'GP1 / I2C1_SCL', defaultFunc: 'I2C1_SCL', category: 'comm', altFunctions: ['GPIOA_29', 'I2C1_SCL', 'UART0_RX', 'PWM_11'], reserved: true, reservedReason: 'System console UART0_RX option', physicalCol: 2, physicalRow: 1 },
  { id: 'J3-7', header: 'J3', pinNumber: 7, name: 'GP2 / PWM_4', defaultFunc: 'PWM_4', category: 'gpio', altFunctions: ['GPIOA_16', 'PWM_4', 'UART1_TX', 'I2C0_SCL'], physicalCol: 3, physicalRow: 0 },
  { id: 'J3-8', header: 'J3', pinNumber: 8, name: 'GP3 / PWM_5', defaultFunc: 'PWM_5', category: 'gpio', altFunctions: ['GPIOA_17', 'PWM_5', 'UART1_RX', 'I2C0_SDA'], physicalCol: 3, physicalRow: 1 },
  { id: 'J3-9', header: 'J3', pinNumber: 9, name: 'GP4 / SPI2_SCK', defaultFunc: 'SPI2_SCK', category: 'comm', altFunctions: ['GPIOA_22', 'SPI2_SCK', 'PWM_6', 'SD1_CLK'], physicalCol: 4, physicalRow: 0 },
  { id: 'J3-10', header: 'J3', pinNumber: 10, name: 'GP5 / SPI2_SDO', defaultFunc: 'SPI2_SDO', category: 'comm', altFunctions: ['GPIOA_23', 'SPI2_SDO', 'PWM_7', 'SD1_CMD'], physicalCol: 4, physicalRow: 1 },
  { id: 'J3-11', header: 'J3', pinNumber: 11, name: 'GP6 / SPI2_SDI', defaultFunc: 'SPI2_SDI', category: 'comm', altFunctions: ['GPIOA_24', 'SPI2_SDI', 'PWM_8', 'I2C3_SCL'], physicalCol: 5, physicalRow: 0 },
  { id: 'J3-12', header: 'J3', pinNumber: 12, name: 'GP7 / SPI2_CS', defaultFunc: 'SPI2_CS', category: 'comm', altFunctions: ['GPIOA_25', 'SPI2_CS', 'PWM_9', 'I2C3_SDA'], physicalCol: 5, physicalRow: 1 },
  { id: 'J3-13', header: 'J3', pinNumber: 13, name: 'GND', defaultFunc: 'GND', category: 'power', voltage: '0V', altFunctions: ['GND'], reserved: true, reservedReason: 'Ground reference', physicalCol: 6, physicalRow: 0 },
  { id: 'J3-14', header: 'J3', pinNumber: 14, name: 'GP8 / PWM_0', defaultFunc: 'PWM_0', category: 'gpio', altFunctions: ['GPIOA_14', 'PWM_0', 'UART2_TX'], physicalCol: 6, physicalRow: 1 },
  { id: 'J3-15', header: 'J3', pinNumber: 15, name: 'GP9 / PWM_1', defaultFunc: 'PWM_1', category: 'gpio', altFunctions: ['GPIOA_15', 'PWM_1', 'UART2_RX'], physicalCol: 7, physicalRow: 0 },
  { id: 'J3-16', header: 'J3', pinNumber: 16, name: 'GP10 / ADC1', defaultFunc: 'ADC1', category: 'adc', voltage: '1.8V max', altFunctions: ['ADC1', 'GPIOB_3'], physicalCol: 7, physicalRow: 1 },
  { id: 'J3-17', header: 'J3', pinNumber: 17, name: 'GP11 / ADC2', defaultFunc: 'ADC2', category: 'adc', voltage: '1.8V max', altFunctions: ['ADC2', 'GPIOB_4'], physicalCol: 8, physicalRow: 0 },
  { id: 'J3-18', header: 'J3', pinNumber: 18, name: 'GP12 / I2C2_SDA', defaultFunc: 'I2C2_SDA', category: 'comm', altFunctions: ['GPIOB_6', 'I2C2_SDA', 'UART3_TX'], physicalCol: 8, physicalRow: 1 },
  { id: 'J3-19', header: 'J3', pinNumber: 19, name: 'GP13 / I2C2_SCL', defaultFunc: 'I2C2_SCL', category: 'comm', altFunctions: ['GPIOB_7', 'I2C2_SCL', 'UART3_RX'], physicalCol: 9, physicalRow: 0 },
  { id: 'J3-20', header: 'J3', pinNumber: 20, name: 'GP14 / UART1_TX', defaultFunc: 'UART1_TX', category: 'comm', altFunctions: ['GPIOA_18', 'UART1_TX', 'I2C1_SCL', 'PWM_12'], physicalCol: 9, physicalRow: 1 },
  { id: 'J3-21', header: 'J3', pinNumber: 21, name: 'GP15 / UART1_RX', defaultFunc: 'UART1_RX', category: 'comm', altFunctions: ['GPIOA_19', 'UART1_RX', 'I2C1_SDA', 'PWM_13'], physicalCol: 10, physicalRow: 0 },
  { id: 'J3-22', header: 'J3', pinNumber: 22, name: 'SYS_RST', defaultFunc: 'CHIP_RST', category: 'system', altFunctions: ['CHIP_RST'], reserved: true, reservedReason: 'Hardware reset line', physicalCol: 10, physicalRow: 1 },
  { id: 'J3-23', header: 'J3', pinNumber: 23, name: 'BOOT_SEL', defaultFunc: 'BOOT_MODE', category: 'system', altFunctions: ['BOOT_MODE'], reserved: true, reservedReason: 'SD/eMMC boot selection strap', physicalCol: 11, physicalRow: 0 },
  { id: 'J3-24', header: 'J3', pinNumber: 24, name: 'GP16 / PWM_2', defaultFunc: 'PWM_2', category: 'gpio', altFunctions: ['GPIOA_20', 'PWM_2', 'SPI1_CS'], physicalCol: 11, physicalRow: 1 },
  { id: 'J3-25', header: 'J3', pinNumber: 25, name: 'GP17 / PWM_3', defaultFunc: 'PWM_3', category: 'gpio', altFunctions: ['GPIOA_21', 'PWM_3', 'SPI1_SCK'], physicalCol: 12, physicalRow: 0 },
  { id: 'J3-26', header: 'J3', pinNumber: 26, name: 'GND', defaultFunc: 'GND', category: 'power', voltage: '0V', altFunctions: ['GND'], reserved: true, reservedReason: 'Ground reference', physicalCol: 12, physicalRow: 1 },
];

// Milk-V Duo S (SG2000) J4 Header (Pins 27–52, bottom dual-row 2x13)
export const J4_PINS: PinDefinition[] = [
  { id: 'J4-27', header: 'J4', pinNumber: 27, name: 'GND', defaultFunc: 'GND', category: 'power', voltage: '0V', altFunctions: ['GND'], reserved: true, reservedReason: 'Ground reference', physicalCol: 0, physicalRow: 0 },
  { id: 'J4-28', header: 'J4', pinNumber: 28, name: 'GP18 / SPI1_SDO', defaultFunc: 'SPI1_SDO', category: 'comm', altFunctions: ['GPIOB_11', 'SPI1_SDO', 'PWM_14'], physicalCol: 0, physicalRow: 1 },
  { id: 'J4-29', header: 'J4', pinNumber: 29, name: 'GP19 / SPI1_SDI', defaultFunc: 'SPI1_SDI', category: 'comm', altFunctions: ['GPIOB_12', 'SPI1_SDI', 'PWM_15'], physicalCol: 1, physicalRow: 0 },
  { id: 'J4-30', header: 'J4', pinNumber: 30, name: 'GP20 / GPIO', defaultFunc: 'GPIOB_13', category: 'gpio', altFunctions: ['GPIOB_13', 'I2C4_SCL', 'UART4_TX'], physicalCol: 1, physicalRow: 1 },
  { id: 'J4-31', header: 'J4', pinNumber: 31, name: 'GP21 / GPIO', defaultFunc: 'GPIOB_14', category: 'gpio', altFunctions: ['GPIOB_14', 'I2C4_SDA', 'UART4_RX'], physicalCol: 2, physicalRow: 0 },
  { id: 'J4-32', header: 'J4', pinNumber: 32, name: 'PWR_EN', defaultFunc: 'PWR_ON', category: 'system', altFunctions: ['PWR_ON'], reserved: true, reservedReason: 'PMIC power enable', physicalCol: 2, physicalRow: 1 },
  { id: 'J4-33', header: 'J4', pinNumber: 33, name: 'GP22 / PWM_6', defaultFunc: 'PWM_6', category: 'gpio', altFunctions: ['GPIOB_15', 'PWM_6', 'SPI3_SCK'], physicalCol: 3, physicalRow: 0 },
  { id: 'J4-34', header: 'J4', pinNumber: 34, name: 'GP23 / PWM_7', defaultFunc: 'PWM_7', category: 'gpio', altFunctions: ['GPIOB_16', 'PWM_7', 'SPI3_SDO'], physicalCol: 3, physicalRow: 1 },
  { id: 'J4-35', header: 'J4', pinNumber: 35, name: 'GP24 / SPI3_SDI', defaultFunc: 'SPI3_SDI', category: 'comm', altFunctions: ['GPIOB_17', 'SPI3_SDI', 'PWM_8'], physicalCol: 4, physicalRow: 0 },
  { id: 'J4-36', header: 'J4', pinNumber: 36, name: 'GP25 / SPI3_CS', defaultFunc: 'SPI3_CS', category: 'comm', altFunctions: ['GPIOB_18', 'SPI3_CS', 'PWM_9'], physicalCol: 4, physicalRow: 1 },
  { id: 'J4-37', header: 'J4', pinNumber: 37, name: 'GP26 / ADC3', defaultFunc: 'ADC3', category: 'adc', voltage: '1.8V max', altFunctions: ['ADC3', 'GPIOB_5'], physicalCol: 5, physicalRow: 0 },
  { id: 'J4-38', header: 'J4', pinNumber: 38, name: 'GND', defaultFunc: 'GND', category: 'power', voltage: '0V', altFunctions: ['GND'], reserved: true, reservedReason: 'Ground reference', physicalCol: 5, physicalRow: 1 },
  { id: 'J4-39', header: 'J4', pinNumber: 39, name: 'UART0_TX', defaultFunc: 'UART0_TX', category: 'system', altFunctions: ['UART0_TX', 'GPIOA_12'], reserved: true, reservedReason: 'Linux Buildroot console TX (115200)', physicalCol: 6, physicalRow: 0 },
  { id: 'J4-40', header: 'J4', pinNumber: 40, name: 'UART0_RX', defaultFunc: 'UART0_RX', category: 'system', altFunctions: ['UART0_RX', 'GPIOA_13'], reserved: true, reservedReason: 'Linux Buildroot console RX (115200)', physicalCol: 6, physicalRow: 1 },
  { id: 'J4-41', header: 'J4', pinNumber: 41, name: 'GP27 / GPIO', defaultFunc: 'GPIOC_0', category: 'gpio', altFunctions: ['GPIOC_0', 'I2S_MCLK'], physicalCol: 7, physicalRow: 0 },
  { id: 'J4-42', header: 'J4', pinNumber: 42, name: 'GP28 / GPIO', defaultFunc: 'GPIOC_1', category: 'gpio', altFunctions: ['GPIOC_1', 'I2S_BCLK'], physicalCol: 7, physicalRow: 1 },
  { id: 'J4-43', header: 'J4', pinNumber: 43, name: 'GP29 / GPIO', defaultFunc: 'GPIOC_2', category: 'gpio', altFunctions: ['GPIOC_2', 'I2S_LRCK'], physicalCol: 8, physicalRow: 0 },
  { id: 'J4-44', header: 'J4', pinNumber: 44, name: 'GP30 / GPIO', defaultFunc: 'GPIOC_3', category: 'gpio', altFunctions: ['GPIOC_3', 'I2S_DO'], physicalCol: 8, physicalRow: 1 },
  { id: 'J4-45', header: 'J4', pinNumber: 45, name: 'GP31 / GPIO', defaultFunc: 'GPIOC_4', category: 'gpio', altFunctions: ['GPIOC_4', 'I2S_DI'], physicalCol: 9, physicalRow: 0 },
  { id: 'J4-46', header: 'J4', pinNumber: 46, name: '3V3_OUT', defaultFunc: '3V3_POWER', category: 'power', voltage: '3.3V', altFunctions: ['3V3_POWER'], reserved: true, reservedReason: 'Regulated 3.3V rail', physicalCol: 9, physicalRow: 1 },
  { id: 'J4-47', header: 'J4', pinNumber: 47, name: 'GP32 / 8051_IO0', defaultFunc: 'PWR_GPIO_0', category: 'gpio', altFunctions: ['PWR_GPIO_0', 'MCU_I2C_SDA'], physicalCol: 10, physicalRow: 0 },
  { id: 'J4-48', header: 'J4', pinNumber: 48, name: 'GP33 / 8051_IO1', defaultFunc: 'PWR_GPIO_1', category: 'gpio', altFunctions: ['PWR_GPIO_1', 'MCU_I2C_SCL'], physicalCol: 10, physicalRow: 1 },
  { id: 'J4-49', header: 'J4', pinNumber: 49, name: 'GP34 / 8051_TX', defaultFunc: 'PWR_UART0_TX', category: 'comm', altFunctions: ['PWR_UART0_TX', 'PWR_GPIO_2'], physicalCol: 11, physicalRow: 0 },
  { id: 'J4-50', header: 'J4', pinNumber: 50, name: 'GP35 / 8051_RX', defaultFunc: 'PWR_UART0_RX', category: 'comm', altFunctions: ['PWR_UART0_RX', 'PWR_GPIO_3'], physicalCol: 11, physicalRow: 1 },
  { id: 'J4-51', header: 'J4', pinNumber: 51, name: 'VREF_1V8', defaultFunc: '1V8_REF', category: 'power', voltage: '1.8V', altFunctions: ['1V8_REF'], reserved: true, reservedReason: 'ADC/CSI analog reference', physicalCol: 12, physicalRow: 0 },
  { id: 'J4-52', header: 'J4', pinNumber: 52, name: 'GND', defaultFunc: 'GND', category: 'power', voltage: '0V', altFunctions: ['GND'], reserved: true, reservedReason: 'Ground reference', physicalCol: 12, physicalRow: 1 },
];

export const ALL_PINS: PinDefinition[] = [...J3_PINS, ...J4_PINS];

export const PIN_BY_ID: Record<string, PinDefinition> = Object.fromEntries(
  ALL_PINS.map((pin) => [pin.id, pin])
);

export const PWR_8051_PIN_IDS = new Set(['J4-47', 'J4-48', 'J4-49', 'J4-50']);

export function isPinAccessibleBy8051(pinId: string | undefined): boolean {
  if (!pinId) return false;
  return PWR_8051_PIN_IDS.has(pinId);
}

export function getPinsForPeripheral(typeId: string): PinDefinition[] {
  const usable = ALL_PINS.filter((p) => p.category !== 'power');
  switch (typeId) {
    case 'pwm_out':
      return usable.filter((p) => p.altFunctions.some((f) => f.startsWith('PWM_')));
    case 'i2c_master':
      return usable.filter((p) => p.altFunctions.some((f) => f.includes('I2C')));
    case 'spi_master':
      return usable.filter((p) => p.altFunctions.some((f) => f.includes('SPI')));
    case 'uart_comm':
      return usable.filter((p) => p.altFunctions.some((f) => f.includes('UART')));
    case 'adc_read':
      return usable.filter((p) => p.altFunctions.some((f) => f.startsWith('ADC')));
    case 'i2s_audio':
      return usable.filter((p) => p.altFunctions.some((f) => f.startsWith('I2S_')));
    default:
      return usable;
  }
}
