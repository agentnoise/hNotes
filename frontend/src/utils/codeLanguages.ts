/** The languages offered for a code block, by name. Any other one that the
 *  Markdown file names is kept and shown as it is written there. */
export const CODE_LANGUAGES: readonly (readonly [value: string, name: string])[] = [
  ['bash', 'Bash'],
  ['c', 'C'],
  ['csharp', 'C#'],
  ['cpp', 'C++'],
  ['css', 'CSS'],
  ['diff', 'Diff'],
  ['go', 'Go'],
  ['html', 'HTML'],
  ['java', 'Java'],
  ['javascript', 'JavaScript'],
  ['json', 'JSON'],
  ['kotlin', 'Kotlin'],
  ['lua', 'Lua'],
  ['makefile', 'Makefile'],
  ['markdown', 'Markdown'],
  ['php', 'PHP'],
  ['plaintext', 'Plain text'],
  ['python', 'Python'],
  ['ruby', 'Ruby'],
  ['rust', 'Rust'],
  ['shell', 'Shell session'],
  ['sql', 'SQL'],
  ['swift', 'Swift'],
  ['toml', 'TOML'],
  ['typescript', 'TypeScript'],
  ['xml', 'XML'],
  ['yaml', 'YAML'],
];

const SHORT: Record<string, string> = {
  js: 'javascript', ts: 'typescript', py: 'python', sh: 'bash', rs: 'rust', rb: 'ruby', yml: 'yaml',
  md: 'markdown', 'c++': 'cpp', cs: 'csharp', 'c#': 'csharp', golang: 'go', kt: 'kotlin', text: 'plaintext', txt: 'plaintext',
};

/** What a language is called: "js" and "javascript" are both JavaScript. */
export function languageName(language: string): string {
  const value = SHORT[language] ?? language;
  return CODE_LANGUAGES.find(([v]) => v === value)?.[1] ?? language;
}

/** A name for the first line of a block: lower case, no spaces or backticks. */
export function cleanLanguage(text: string): string {
  return text.trim().toLowerCase().replace(/[^a-z0-9_+#.-]/g, '');
}
