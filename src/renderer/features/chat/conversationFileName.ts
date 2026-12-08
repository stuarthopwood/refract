/** The file name of a Conversation's path; the list returns a full path and the backend takes the name alone. */
export function conversationFileName(file: string): string {
  return file.slice(Math.max(file.lastIndexOf('/'), file.lastIndexOf('\\')) + 1)
}
