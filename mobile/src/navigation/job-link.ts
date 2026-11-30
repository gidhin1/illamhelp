// Match only the app's job route. Authentication callbacks have their own handler.
export function jobIdFromLink(url: string): string | null {
  const match = /^illamhelp:\/\/jobs\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/?(?:#job-applicants)?$/i.exec(url);
  return match?.[1].toLowerCase() ?? null;
}
