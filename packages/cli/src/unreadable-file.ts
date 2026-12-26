/** The command-line tool reads its journals from files, so it says what to check in the file's terms. */
export function unreadableFileMessage(path: string): string {
  // An empty path is shown as two quotes, so the message still names something.
  const shown = path === "" ? '""' : path;
  return `Cannot read ${shown}. Check that the file exists and can be read, then try again.`;
}

/** A print command prints the file back as text, so bytes that are not UTF-8 would come back changed. */
export function notUtf8FileMessage(path: string, command: string): string {
  return `${path} holds bytes that are not UTF-8 text, so ${command} would change them. Save it as UTF-8, then try again.`;
}
