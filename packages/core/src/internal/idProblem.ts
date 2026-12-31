/** What is wrong with the id of a plugin, a realm or an entry of a registry, if anything. */
export const idProblem = (id: unknown): string | undefined => typeof id === "string" && id !== "" && id.trim() === id ? undefined : "id is empty, not a string, or has surrounding whitespace"
