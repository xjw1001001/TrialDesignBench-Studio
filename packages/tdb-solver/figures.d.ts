export function figureLength(text: string, page: number): number
export function figureTexts(pages: string[]): { page: number; text: string }[]
export function withFigureText(
  pages: string[],
  transcriptions: { page: number; text: string }[],
): string[]
export function withoutFigureText(pages: string[]): string[]
