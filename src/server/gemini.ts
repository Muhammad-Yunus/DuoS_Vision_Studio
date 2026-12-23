import { GoogleGenAI } from '@google/genai';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

export async function askEmbeddedAssistant(params: {
  question: string;
  contextSummary: string;
}): Promise<string> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is not configured in server environment secrets.');
  }

  const systemInstruction = `You are a Principal Embedded Vision Engineer specializing in the Milk-V Duo S (Sophgo SG2000 SoC) running Milk-V Duo Buildroot SDK V2 (RISC-V C906 @ 1GHz Linux + C906 @ 700MHz FreeRTOS + 8051 MCU, 512MB DDR3 with 256MB ION/CMA pool, 0.5 TOPS INT8 TPU, OV5647 MIPI-CSI).

Give concise, actionable, accurate technical answers referencing real Sophgo CVI/TDL SDK APIs (CVI_SYS_Bind, CVI_VB_SetConfig, CVI_VPSS_GetChnFrame, CVI_TDL_Detection, /dev/cvi-rtos-cmdqu, duo-pinmux) and SG2000 J3/J4 pinout rules. Keep responses structured and brief.`;

  const prompt = `Current DuoS Vision Studio workspace state:\n${params.contextSummary}\n\nUser question:\n${params.question}`;

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input: prompt,
    system_instruction: systemInstruction,
    generation_config: { thinking_level: 'low' },
    store: false,
  });

  return interaction.output_text ?? 'No response text was returned by the model.';
}
