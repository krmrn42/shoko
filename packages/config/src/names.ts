/**
 * The form names are compared in. The single definition (D25, review of PR #58): whether
 * two library names are the same name, whether a name ends in a tag, whether a hint reads
 * as another resource's id, and which library an agent means by a name are all decided on
 * `nameKey` and on nothing else. A second regular expression or `normalize` call that
 * decides equality or shape somewhere else is how a name was made to look like another
 * three times (a tag in the name, full-width brackets, an invisible mark after the tag).
 *
 * The key is never stored or shown: it only answers "is this the same to a reader?".
 */

// Everything a reader cannot see: characters Unicode says to ignore by default (joiners,
// variation selectors, fillers, tag characters), every control, format, private-use and
// unassigned character, and the letters that draw nothing.
const INVISIBLE = /[\p{Default_Ignorable_Code_Point}\p{C}\u2800]|\u17B4|\u17B5/gu;

/**
 * What two names must differ in to be different names: compared without compatibility
 * variants (full-width and presentation forms, ligatures), without anything a reader
 * cannot see, without runs or edges of white space, and without case. Two names with one
 * key look the same to a person and to an agent, whatever their bytes.
 */
export function nameKey(name: string): string {
  return name
    .normalize("NFKC")
    .replace(/[\p{Zl}\p{Zp}]/gu, " ")
    .replace(INVISIBLE, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * The tag a name ends in, in the compared form, or null: the text of a closing group in
 * square brackets ("Meeting notes [sp-1]" ends in "sp-1"). Whatever is a bracket to
 * `nameKey` is a bracket here, and whatever `nameKey` drops does not hide one.
 */
export function tagAtEnd(name: string): string | null {
  const key = nameKey(name);
  if (!key.endsWith("]")) return null;
  const open = key.lastIndexOf("[");
  const inner = open === -1 ? null : key.slice(open + 1, -1);
  return inner === null || inner.includes("]") ? null : inner.trim();
}

/**
 * `text` with every character that is a square bracket in the compared form turned into a
 * space: text put inside a tag can then neither close it nor open another.
 */
export function withoutBrackets(text: string): string {
  return [...text]
    .map((character) => (/[[\]]/.test(nameKey(character)) ? " " : character))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}
