// Text helpers written by a person.
export function capitalise(word: string): string {
  if (word.length === 0) return word;
  return word[0].toUpperCase() + word.slice(1);
}

export function slugify(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, '-');
}
