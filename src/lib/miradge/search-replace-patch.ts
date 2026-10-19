export type SearchReplacePatch = {
  search: string;
  replace: string;
};

const SEARCH_MARKER = "<<<<<<< SEARCH\n";
const SEPARATOR_MARKER = "\n=======\n";
const REPLACE_MARKER = "\n>>>>>>> REPLACE";

export function parseSearchReplacePatches(output: string): SearchReplacePatch[] {
  const text = output.replace(/\r\n/g, "\n");
  const patches: SearchReplacePatch[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    const start = text.indexOf(SEARCH_MARKER, cursor);
    if (start < 0) {
      if (text.slice(cursor).trim()) {
        throw new Error("Unexpected text outside the SEARCH/REPLACE patch blocks.");
      }
      break;
    }

    if (text.slice(cursor, start).trim()) {
      throw new Error("Patch output must contain only SEARCH/REPLACE blocks.");
    }

    const searchStart = start + SEARCH_MARKER.length;
    const separator = text.indexOf(SEPARATOR_MARKER, searchStart);
    if (separator < 0) {
      throw new Error("A SEARCH block is missing its ======= separator.");
    }

    const replaceStart = separator + SEPARATOR_MARKER.length;
    const end = text.indexOf(REPLACE_MARKER, replaceStart);
    if (end < 0) {
      throw new Error("A patch is missing its >>>>>>> REPLACE marker.");
    }

    const search = text.slice(searchStart, separator);
    const replace = text.slice(replaceStart, end);
    if (!search.trim()) {
      throw new Error("A SEARCH block cannot be empty; use a nearby existing line as context.");
    }

    patches.push({ search, replace });
    cursor = end + REPLACE_MARKER.length;
  }

  if (patches.length === 0) {
    throw new Error("No valid SEARCH/REPLACE patch blocks were returned.");
  }

  return patches;
}

function countOccurrences(text: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let from = 0;
  while (true) {
    const index = text.indexOf(needle, from);
    if (index < 0) return count;
    count += 1;
    from = index + needle.length;
  }
}

export function applySearchReplacePatches(source: string, output: string): string {
  const patches = parseSearchReplacePatches(output);
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  let candidate = source;

  for (const patch of patches) {
    const search = patch.search.replace(/\r\n/g, "\n").replace(/\n/g, eol);
    const replace = patch.replace.replace(/\r\n/g, "\n").replace(/\n/g, eol);
    const count = countOccurrences(candidate, search);

    if (count === 0) {
      throw new Error("Patch could not be applied: a SEARCH block did not match the current file. No changes were applied.");
    }
    if (count > 1) {
      throw new Error("Patch is ambiguous: a SEARCH block matched more than once. Add more surrounding context. No changes were applied.");
    }

    const index = candidate.indexOf(search);
    candidate = candidate.slice(0, index) + replace + candidate.slice(index + search.length);
  }

  return candidate;
}
