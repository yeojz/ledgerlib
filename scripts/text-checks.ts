import MarkdownIt from "markdown-it";
import { readUseCaseSource } from "../docs/site/.vitepress/use-cases/source.ts";

export type Finding = {
  readonly line: number;
  readonly rule: string;
  readonly message: string;
};

const curlyQuote = /[\u2018\u2019\u201C\u201D]/;
const emDash = /\u2014/;
// A home directory, except the invented `example` and `user` homes, or a temporary directory.
const localPath =
  /\/(?:Users|home)\/(?!(?:example|user)(?![\w-]|\.\w))|(?:^|[\s"'`(=:])\/(?:tmp|var\/folders|private\/(?:tmp|var))\//;
const agentPath = /\.claude\//;
// A link to the provenance register: a page summarises the row in plain words instead.
const docsLink = /\]\([^)]*PROVENANCE/;
// The register named by a bare URL rather than a Markdown link, in any case and with or without
// a scheme, but not a longer name such as a provenance-notes folder.
const bareDocsLink = /(?:https?:)?\/\/[^\s<>]*?\/PROVENANCE(?:\.md)?(?=[/#?\s.,;:<>)"'`]|$)/i;
// A Markdown reference definition that points at it, such as `[where]: ../PROVENANCE.md`,
// indented up to three spaces and inside any number of blockquotes.
const referenceDocsLink = /^(?: {0,3}> ?)* {0,3}\[[^\]]+\]:\s*<?[^\s>]*PROVENANCE/;
// The same link as a component writes it: an href, a router link's to or a VitePress link prop,
// bound or not, quoted or not. A longer attribute name that ends in one of these, such as photo,
// is not one.
const componentDocsLink =
  /(?<![\w-])(?:href|to|link)\s*=\s*(?:(["'])(?:(?!\1).)*?|[^\s"'<>]*?)PROVENANCE/;
// Any quoted string that is such a link, wherever it sits: a value on the line after its
// attribute, a bound object, a template literal, or data in the script. PROVENANCE counts as a
// path, at the start of the string or after a slash, and not as a word of prose.
const quotedDocsLink = /(["'`])(?:(?:(?!\1)[^\n])*?\/)?PROVENANCE(?:\.md)?(?=[#?"'`)]|$)/;

// American forms seen in this repository's prose, with the shapes they come in.
const americanSpelling =
  /\b(?:\w+(?:iz|yz)(?:e|es|ed|ing|ation|ations|er|ers)|behaviors?|behavioral|colors?|color(?:ed|ing)|favor(?:s|ed|ite|able)?|labeled|labeling|modeled|modeling|canceled|canceling|traveled|signaled|totaled|totaling|defense)\b/gi;
const notSpelling = new Set([
  "size",
  "sizes",
  "sized",
  "sizing",
  "resize",
  "resized",
  "seize",
  "prize",
  "prizes",
  "citizen",
]);

// Each page directly under these folders, other than its index, follows the site's frame, in this
// order; a page in a sub-folder is not checked.
const docsFrames: Readonly<Record<string, readonly string[]>> = {
  commands: ["Usage", "Options", "Troubleshooting", "Differences from ledger"],
  extensions: ["Features", "Troubleshooting", "Differences from ledger"],
  features: ["Features", "Troubleshooting", "Differences from ledger"],
  orchestrator: ["Usage", "Troubleshooting"],
};

// The only code blocks a use case's source may hold; their text comes from files, never the page.
const useCaseLanguages: ReadonlySet<string> = new Set(["ledgerlib-run", "ledgerlib-journal"]);
// A use case's source; the gallery's index and the explorer's route share its folder.
const useCaseSource = /^docs\/site\/use-cases\/(?!index\.md$)[^/[]+\.md$/;

function americanWordsIn(prose: string): readonly string[] {
  return (prose.match(americanSpelling) ?? []).filter(
    (word) => !notSpelling.has(word.toLowerCase()) && !/[a-z][A-Z]/.test(word),
  );
}

// Code, link targets and cited manual section titles are kept as their sources write them.
function withoutCode(line: string): string {
  return line
    .replace(/`[^`]*`/g, "")
    .replace(/\]\([^)]*\)/g, "]")
    .replace(/§[\d.]+ [^,;(|]*/g, "");
}

// The info strings of a shell block, which shows a command as the reader types it.
const shellInfo = /^(?:sh|bash|shell|console)\b/;
// The folders whose pages show every command's output with a run block, rendered from a snapshot
// of the built command-line tool, so a command and its output may not be pasted there.
const runBlockFolder = /^docs\/site\/guide\//;
// A ledgerlib command as a shell block shows it, typed bare or after a `$ ` prompt.
const ledgerlibCommand = /^\s*(?:\$\s+)?ledgerlib\s/;

// A shell block whose prompted lines are commands shows what each printed on the lines that have no
// prompt, so a prompted ledgerlib command with such a line after it pastes its output there.
function holdsPastedOutput(content: string): boolean {
  const lines = content.split("\n");
  const command = lines.findIndex((line) => /^\s*\$\s+ledgerlib\s/.test(line));
  return command !== -1 && lines.slice(command + 1).some((line) => !/^\s*(?:\$|$)/.test(line));
}

type MarkdownLayout = {
  /** Zero-based lines inside fenced or indented code, wherever the block sits. */
  readonly codeLines: ReadonlySet<number>;
  /** The text of each second-level heading, in page order. */
  readonly headings: readonly string[];
  /** The target of each link the page renders, with the zero-based first line of its block or table row. */
  readonly links: readonly { readonly line: number; readonly href: string }[];
  /** Each fenced or indented code block's first zero-based line and info string, empty when it has none. */
  readonly codeBlocks: readonly { readonly line: number; readonly info: string }[];
  /** The first zero-based line of each block of raw HTML that holds a pre or code element. */
  readonly htmlCode: readonly number[];
  /**
   * The first zero-based line of each shell block holding a ledgerlib command with a code block
   * right after it, or with its output on the block's own lines after a `$ ` prompt.
   */
  readonly pastedOutputs: readonly number[];
};

// The site renders its pages with markdown-it, raw HTML allowed, so reading them with it finds the
// same code blocks, headings and links, inside blockquotes, list items and tables too, and a link
// split over lines or made from a reference definition anywhere on the page.
const markdownParser = new MarkdownIt({ html: true });

// A page's frontmatter is data for the site, not Markdown, so it is read as blank lines.
function withoutFrontmatter(text: string): string {
  const lines = text.split("\n");
  const end = lines.findIndex((line, index) => index > 0 && line.trimEnd() === "---");
  if (lines[0]?.trimEnd() !== "---" || end === -1) {
    return text;
  }
  return lines.map((line, index) => (index <= end ? "" : line)).join("\n");
}

function markdownLayout(text: string): MarkdownLayout {
  const tokens = markdownParser.parse(withoutFrontmatter(text), {});
  const codeLines = new Set<number>();
  const headings: string[] = [];
  const links: { line: number; href: string }[] = [];
  // A table cell's text carries no line of its own, so it takes the line of its row.
  let blockLine = 0;
  const codeBlocks: { line: number; info: string }[] = [];
  const htmlCode: number[] = [];
  const pastedOutputs: number[] = [];
  for (const [index, token] of tokens.entries()) {
    blockLine = token.map?.[0] ?? blockLine;
    if ((token.type === "fence" || token.type === "code_block") && token.map !== null) {
      for (let line = token.map[0]; line < token.map[1]; line += 1) {
        codeLines.add(line);
      }
      codeBlocks.push({ line: token.map[0], info: token.info.trim() });
      const next = tokens[index + 1];
      const shell = shellInfo.test(token.info.trim());
      const followed = next?.type === "fence" && !shellInfo.test(next.info.trim());
      const commands = token.content.split("\n").some((line) => ledgerlibCommand.test(line));
      if (shell && commands && (followed || holdsPastedOutput(token.content))) {
        pastedOutputs.push(token.map[0]);
      }
    }
    if (
      token.type === "html_block" &&
      token.map !== null &&
      /<(?:pre|code)\b/i.test(token.content)
    ) {
      htmlCode.push(token.map[0]);
    }
    if (token.type === "heading_open" && token.tag === "h2") {
      headings.push(tokens[index + 1]?.content ?? "");
    }
    for (const child of token.children ?? []) {
      const href = child.type === "link_open" ? child.attrGet("href") : null;
      if (typeof href === "string") {
        links.push({ line: blockLine, href });
      }
    }
  }
  return { codeLines, headings, links, codeBlocks, htmlCode, pastedOutputs };
}

// A link to a page of the site by its path from the root, such as `/commands/`, rather than by
// its relative path, which works on the site and wherever the Markdown is read as files. A
// protocol-relative URL is not one.
const absolutePageLink = /^\/(?!\/)/;
// A relative link that does not name a page's `.md` file: one whose last part names no file, such
// as `../reference/compatibility#a` or `../commands/`, or names the built `.html` page, such as
// `../reference/compatibility.html#a`. A URL with a scheme and an anchor on the same page are not
// one, and nor is a link to another kind of file.
const otherPageLink =
  /^(?![a-z][a-z\d+.-]*:|[/#])(?:[^?#]*\/)?(?:[^./?#]*|[^/?#]*\.html)(?:[?#]|$)/i;

function pageLinkFinding(line: number, href: string): Finding | undefined {
  if (absolutePageLink.test(href)) {
    return {
      line,
      rule: "docs-absolute-link",
      message: "Link the page by its relative path, such as ../commands/index.md.",
    };
  }
  if (otherPageLink.test(href)) {
    return {
      line,
      rule: "docs-page-link",
      message: "Link the page by its .md file, such as ../commands/index.md.",
    };
  }
  return undefined;
}

/** One finding for each line and rule, however many links the line holds. */
function pageLinkFindings(layout: MarkdownLayout): Finding[] {
  const findings = new Map<string, Finding>();
  for (const { line, href } of layout.links) {
    const finding = pageLinkFinding(line + 1, href);
    if (finding !== undefined) {
      findings.set(`${finding.line} ${finding.rule}`, finding);
    }
  }
  return [...findings.values()];
}

const useCaseJournal = /^docs\/site\/use-cases\/[^/]+\/[^/]+\.journal$/;
const useCaseSnapshot = /^docs\/site\/use-cases\/[^/]+\/runs\.snapshot\.json$/;
// A transaction's first line: its date, an auxiliary date, a status and a code, then its payee.
const transactionHeader = /^\d{4}[-/]\d{2}[-/]\d{2}(?:=\S+)?\s+(?:[*!]\s*)?(?:\([^)]*\)\s*)?(.*)$/;

/** A journal line's prose: a transaction's payee and note, and any comment; never an account or amount. */
function journalProse(line: string): string | undefined {
  const header = transactionHeader.exec(line)?.[1];
  if (header !== undefined) {
    return header;
  }
  // A top-level comment line may start with any of ledger's comment characters; a #ledgerlib line is a directive.
  if (/^[#%|*]/.test(line) && !line.startsWith("#ledgerlib")) {
    return line.slice(1);
  }
  const comment = line.indexOf(";");
  return comment === -1 ? undefined : line.slice(comment + 1);
}

/** The text of a JSON line's string values, its keys left out. */
function jsonStringProse(line: string): string | undefined {
  const values = [...line.matchAll(/"((?:[^"\\]|\\.)*)"(\s*:)?/g)]
    .filter((match) => match[2] === undefined)
    .map((match) => JSON.parse(`"${match[1] ?? ""}"`) as string);
  return values.length === 0 ? undefined : values.join(" ");
}

/** Spelling is checked only when `proseOf` is given, on the prose it gives for a line. */
function proseFindings(
  lines: readonly string[],
  path: string,
  proseOf?: (index: number) => string | undefined,
): Finding[] {
  const findings: Finding[] = [];
  const markdown = path.endsWith(".md");
  for (const [index, line] of lines.entries()) {
    const at = index + 1;
    if (curlyQuote.test(line)) {
      findings.push({ line: at, rule: "curly-quote", message: "Use straight quotes." });
    }
    if (emDash.test(line)) {
      findings.push({ line: at, rule: "em-dash", message: "Use a comma, colon or full stop." });
    }
    if (localPath.test(line) || (markdown && agentPath.test(line))) {
      findings.push({ line: at, rule: "local-path", message: "Remove the local path." });
    }
    const prose = proseOf?.(index);
    if (prose !== undefined) {
      for (const word of americanWordsIn(withoutCode(prose))) {
        findings.push({
          line: at,
          rule: "spelling",
          message: `Use the British spelling of "${word}".`,
        });
      }
    }
  }
  return findings;
}

// A source the explorer cannot read is refused here with the line its reader names.
function useCaseSourceFindings(text: string): Finding[] {
  try {
    readUseCaseSource(text);
    return [];
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return [
      {
        line: Number(/\bline (\d+)/.exec(message)?.[1] ?? "1"),
        rule: "docs-use-case-source",
        message,
      },
    ];
  }
}

function docsFindings(
  path: string,
  text: string,
  lines: readonly string[],
  layout: MarkdownLayout,
): Finding[] {
  const findings: Finding[] = [];
  for (const [index, line] of lines.entries()) {
    // A page may hold raw HTML or a component, so its links are read as a component's are too.
    if (
      docsLink.test(line) ||
      bareDocsLink.test(line) ||
      referenceDocsLink.test(line) ||
      componentDocsLink.test(line)
    ) {
      findings.push({
        line: index + 1,
        rule: "docs-link",
        message: "Summarise the provenance row in plain words instead of linking it.",
      });
    }
  }
  findings.push(...pageLinkFindings(layout));
  if (runBlockFolder.test(path)) {
    for (const line of layout.pastedOutputs) {
      findings.push({
        line: line + 1,
        rule: "docs-pasted-output",
        message:
          "Show a command and its output with a ledgerlib-run block, which renders the output from the page's snapshot.",
      });
    }
  }
  if (useCaseSource.test(path)) {
    findings.push(...useCaseSourceFindings(text));
  }
  // A use case's code comes from its journals and its snapshot, so no output can be pasted beside them.
  if (/^docs\/site\/use-cases\/[^/]+\.md$/.test(path)) {
    const blocks = [
      ...layout.codeBlocks.filter(
        (block) => !useCaseLanguages.has(block.info.split(/\s+/)[0] ?? ""),
      ),
      ...layout.htmlCode.map((line) => ({ line, info: "html" })),
    ];
    for (const block of blocks) {
      findings.push({
        line: block.line + 1,
        rule: "docs-use-case-fence",
        message:
          "A use case shows a command and its output with a ledgerlib-run block, and a journal with a ledgerlib-journal block naming its file.",
      });
    }
  }
  const folder = /^docs\/site\/([a-z-]+)\/(?!index\.md$)[^/]+\.md$/.exec(path)?.[1];
  const frame = folder === undefined ? undefined : docsFrames[folder];
  if (frame !== undefined) {
    const found = layout.headings.filter((heading) => frame.includes(heading));
    if (found.join("\n") !== frame.join("\n")) {
      findings.push({
        line: 1,
        rule: "docs-frame",
        message: `Give the page the sections ${frame.join(", ")}, in that order.`,
      });
    }
  }
  return findings;
}

// Legal texts and generated files are kept as they are written.
const skippedPath = /(?:^|\/)(?:LICENSE|NOTICE)$|^pnpm-lock\.yaml$/;
const textPath =
  /\.(?:md|ts|mts|js|json|journal|ya?ml|txt|sh|vue)$|^\.githooks\/|^\.git(?:ignore|attributes)$/;

/** The paths of a listing that the default scan reads: every text file but the skipped ones. */
export function scannedPaths(paths: readonly string[]): readonly string[] {
  return paths.filter((path) => textPath.test(path) && !skippedPath.test(path));
}

// A component's script and style blocks are code, spelt as their languages spell. A block opens
// with its tag at the start of a line, and may close on that line.
function vueCodeLines(lines: readonly string[]): ReadonlySet<number> {
  const codeLines = new Set<number>();
  let closing: string | undefined;
  for (const [index, line] of lines.entries()) {
    if (closing === undefined) {
      // The tag may end the line, its attributes following on the next lines.
      const block = /^<(script|style)(?=[\s/>]|$)/.exec(line)?.[1];
      if (block === undefined) {
        continue;
      }
      codeLines.add(index);
      const tagEnd = line.indexOf(">");
      const selfClosing = tagEnd > 0 && line[tagEnd - 1] === "/";
      closing = selfClosing || line.includes(`</${block}>`) ? undefined : `</${block}>`;
      continue;
    }
    codeLines.add(index);
    if (line.includes(closing)) {
      closing = undefined;
    }
  }
  return codeLines;
}

// Attributes whose value a reader sees or hears, the props VitePress's own components show as
// text among them. `v-text` and `v-html` are always bound; a button input shows its `value`.
const proseAttribute =
  /^(?:title|alt|label|placeholder|summary|text|details|heading|description|aria-(?:label|description|placeholder|roledescription|valuetext))$/;
const boundProse = /^v-(?:text|html)$/;
const buttonInput = /^<input\b[^>]*\stype\s*=\s*(["']?)(?:submit|reset|button)\1[\s/>]/i;
const vueTag =
  /<\/?[A-Za-z][^\s/>]*(?:\s+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>]+))?)*\s*\/?>/g;
const vueAttribute = /([^\s"'<>/=]+)\s*=\s*("[^"]*"|'[^']*')/g;
const vueExpression = /\{\{[\s\S]*?\}\}/g;
const stringLiteral = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g;

// Blanking keeps every line where it was, so a finding names the line the word is on.
function blank(text: string): string {
  return text.replace(/[^\n]/g, " ");
}

// A template literal's text is prose and its substitutions are code; its backticks are blanked
// too, or the spelling check would take the literal for Markdown code and skip it.
function literalProse(literal: string): string {
  if (!literal.startsWith("`")) {
    return literal;
  }
  return ` ${literal.slice(1, -1).replace(/\$\{[^}]*\}/g, blank)} `;
}

function onlyStrings(code: string): string {
  let kept = "";
  let at = 0;
  for (const literal of code.matchAll(stringLiteral)) {
    kept += blank(code.slice(at, literal.index)) + literalProse(literal[0]);
    at = literal.index + literal[0].length;
  }
  return kept + blank(code.slice(at));
}

function isProse(tag: string, name: string): boolean {
  return proseAttribute.test(name) || (name === "value" && buttonInput.test(tag));
}

function proseOfTag(tag: string): string {
  let kept = "";
  let at = 0;
  for (const attribute of tag.matchAll(vueAttribute)) {
    const name = attribute[1] ?? "";
    const value = attribute[2] ?? "";
    const bound = /^(?::|v-bind:)/.test(name) || boundProse.test(name);
    if (!boundProse.test(name) && !isProse(tag, name.replace(/^(?::|v-bind:)/, ""))) {
      continue;
    }
    const start = attribute.index + attribute[0].length - value.length;
    kept += blank(tag.slice(at, start));
    kept += bound ? ` ${onlyStrings(value.slice(1, -1))} ` : value;
    at = start + value.length;
  }
  return kept + blank(tag.slice(at));
}

/**
 * The prose of a component's template, line for line: its visible text, the values of the
 * attributes that hold prose, and the string literals inside an expression. Tag and attribute
 * names, the values of other attributes and directives, and the rest of an expression are code.
 */
function vueProse(lines: readonly string[], codeLines: ReadonlySet<number>): readonly string[] {
  const template = lines.map((line, index) => (codeLines.has(index) ? "" : line)).join("\n");
  return template.replace(vueTag, proseOfTag).replace(vueExpression, onlyStrings).split("\n");
}

function componentLinkFindings(lines: readonly string[]): Finding[] {
  const findings: Finding[] = [];
  for (const [index, line] of lines.entries()) {
    if (
      docsLink.test(line) ||
      bareDocsLink.test(line) ||
      componentDocsLink.test(line) ||
      quotedDocsLink.test(line)
    ) {
      findings.push({
        line: index + 1,
        rule: "docs-link",
        message: "Summarise the provenance row in plain words instead of linking it.",
      });
    }
  }
  return findings;
}

/** Checks one tracked file's text; the path decides which rules apply. */
export function checkText(path: string, text: string): Finding[] {
  const lines = text.split("\n");
  if (path.endsWith(".vue")) {
    const codeLines = vueCodeLines(lines);
    const prose = vueProse(lines, codeLines);
    const findings = proseFindings(lines, path, (index) =>
      codeLines.has(index) ? undefined : prose[index],
    );
    return path.startsWith("docs/site/")
      ? [...findings, ...componentLinkFindings(lines)]
      : findings;
  }
  // A use case's journals and snapshot are shown on its page, so their prose keeps its spelling.
  if (useCaseJournal.test(path)) {
    return proseFindings(lines, path, (index) => journalProse(lines[index] ?? ""));
  }
  if (useCaseSnapshot.test(path)) {
    return proseFindings(lines, path, (index) => jsonStringProse(lines[index] ?? ""));
  }
  if (!path.endsWith(".md")) {
    return proseFindings(lines, path);
  }
  const layout = markdownLayout(text);
  const findings = proseFindings(lines, path, (index) =>
    layout.codeLines.has(index) ? undefined : lines[index],
  );
  if (path.startsWith("docs/site/")) {
    findings.push(...docsFindings(path, text, lines, layout));
  }
  return findings;
}

const conventionalSubject =
  /^(?:build|chore|ci|docs|feat|fix|perf|refactor|revert|style|test)(?:\([a-z0-9-]+\))?!?: \S/;

/** Checks a commit message as git hands it to the commit-msg hook. */
export function checkCommitMessage(text: string): Finding[] {
  const kept: string[] = [];
  for (const line of text.split("\n")) {
    if (/^# -+ >8 -+$/.test(line)) {
      break;
    }
    kept.push(line.startsWith("#") ? "" : line);
  }
  const findings: Finding[] = [];
  if (!conventionalSubject.test(kept[0] ?? "")) {
    findings.push({
      line: 1,
      rule: "commit-subject",
      message: "Write the subject as a Conventional Commit, such as feat(core): read a directive.",
    });
  }
  if (kept.slice(1).every((line) => line.trim() === "")) {
    findings.push({ line: 2, rule: "commit-body", message: "Add a body that says why." });
  }
  const codeLines = markdownLayout(kept.join("\n")).codeLines;
  return [
    ...findings,
    ...proseFindings(kept, "COMMIT_EDITMSG", (index) =>
      codeLines.has(index) ? undefined : kept[index],
    ),
  ];
}
