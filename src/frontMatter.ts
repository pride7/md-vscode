const FRONT_MATTER = /^(?:---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)|\+\+\+[ \t]*\r?\n[\s\S]*?\r?\n\+\+\+)[ \t]*(?:\r?\n|$)(?:[ \t]*\r?\n)*/;

/**
 * Splits YAML (`---`) or TOML (`+++`) front matter off the top of a document.
 * The editor has no front matter support and would turn it into a rule and a
 * setext heading, so it is kept aside verbatim, trailing blank lines included.
 */
export function splitFrontMatter(text: string): { frontMatter: string; body: string } {
  const match = FRONT_MATTER.exec(text);
  return match ? { frontMatter: match[0], body: text.slice(match[0].length) } : { frontMatter: '', body: text };
}
