/**
 * The ledgerlib lines that set one plugin's options, from those options written as a JSON object:
 * one `option` line for each, or a `plugin uses` line when there are none. Each line ends with LF.
 */
export function optionLines(plugin: string, options: string): string {
  const entries = Object.entries(JSON.parse(options) as Readonly<Record<string, unknown>>);
  if (entries.length === 0) {
    return `#ledgerlib plugin uses ${plugin}\n`;
  }
  return entries
    .map(([name, value]) => `#ledgerlib option ${plugin} ${name} ${JSON.stringify(value)}\n`)
    .join("");
}
