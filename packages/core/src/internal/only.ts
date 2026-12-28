/** An absent value leaves no trace in a record. */
export const only = <K extends string, V>(name: K, value: V | undefined) => (value === undefined ? {} : { [name]: value }) as { readonly [_ in K]?: V }
