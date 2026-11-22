/**
 * Second security review N3: how the free daily embedding budget (FREE_DAILY_EMBED_BYTES)
 * is shared. No imports, so public pages (client components included) can show the same
 * numbers through `@shoko/config/free-embedding`.
 *
 * One person may take FREE_PERSON_DAILY_EMBED_BYTES a UTC day, across the free
 * organizations they created; bytes stay counted whatever is deleted. FREE_EMBED_RESERVE_BYTES
 * of the global budget is used only once the rest is gone, and only by people whose day so
 * far is at most FREE_RESERVE_PER_PERSON_BYTES. The configuration refuses a global budget
 * that is not larger than allowance plus reserve, so one person alone can never use up the
 * unreserved part: with 200 MB, 150 MB + 25 MB leaves at least 25 MB of it for others.
 */
export const FREE_PERSON_DAILY_EMBED_BYTES = 150_000_000;
export const FREE_EMBED_RESERVE_BYTES = 25_000_000;
export const FREE_RESERVE_PER_PERSON_BYTES = 5_000_000;
