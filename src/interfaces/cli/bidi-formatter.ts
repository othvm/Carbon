import { render } from 'bidi-shaper';

export class BidiFormatter {
  private static enabled = true;

  public static isEnabled(): boolean {
    return BidiFormatter.enabled;
  }

  public static setEnabled(val: boolean): void {
    BidiFormatter.enabled = val;
  }

  public static toggle(): boolean {
    BidiFormatter.enabled = !BidiFormatter.enabled;
    return BidiFormatter.enabled;
  }

  public static hasArabic(text: string): boolean {
    return /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(text);
  }

  /**
   * Word-wraps a logical line so visual line order stays top-to-bottom
   * before BiDi visual reordering is applied to each wrapped line.
   */
  private static wrapLine(line: string, maxWidth: number): string[] {
    if (line.length <= maxWidth || maxWidth <= 20) {
      return [line];
    }

    const words = line.split(' ');
    const wrapped: string[] = [];
    let current = '';

    for (const word of words) {
      if (!current) {
        current = word;
      } else if (current.length + 1 + word.length <= maxWidth) {
        current += ' ' + word;
      } else {
        wrapped.push(current);
        current = word;
      }
    }
    if (current) {
      wrapped.push(current);
    }
    return wrapped;
  }

  /**
   * Formats text for LTR-only terminals (Windows Terminal / PowerShell / conhost)
   * using Unicode UAX #9 BiDi reordering + Arabic contextual glyph shaping.
   */
  public static format(text: string, terminalWidth?: number): string {
    if (!BidiFormatter.enabled || !BidiFormatter.hasArabic(text)) {
      return text;
    }

    const maxWidth = terminalWidth || (process.stdout.columns ? Math.max(40, process.stdout.columns - 2) : 80);
    const inputLines = text.split(/\r?\n/);
    const outputLines: string[] = [];

    for (const rawLine of inputLines) {
      if (!BidiFormatter.hasArabic(rawLine)) {
        outputLines.push(rawLine);
        continue;
      }

      const wrapped = BidiFormatter.wrapLine(rawLine, maxWidth);
      for (const segment of wrapped) {
        outputLines.push(
          render(segment, {
            direction: 'auto',
            shape: true,
            ligatures: true,
            mirror: true,
            tashkeel: 'strip',
            paragraphs: 'split',
          })
        );
      }
    }

    return outputLines.join('\n');
  }
}
