import { useRef, useState, type ReactNode } from "react";
import { Button, Field, TextInput } from "./primitives";

interface VisibleRowsProps<T> {
  rows: T[];
  label: string;
  placeholder: string;
  // Explicitly select displayed values. Audit records also carry private metadata.
  fields: (row: T) => string[];
  children: (matches: T[]) => ReactNode;
}

export function VisibleRows<T>(props: VisibleRowsProps<T>) {
  return props.rows.length < 5 ? props.children(props.rows) : <FilteredRows {...props} />;
}

function FilteredRows<T>({ rows, label, placeholder, fields, children }: VisibleRowsProps<T>) {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const term = query.trim().toLowerCase();
  const matches = term
    ? rows.filter(row => fields(row).some(value => value.toLowerCase().includes(term)))
    : rows;

  return (
    <>
      <div className="visible-row-filter">
        <Field label={label}>
          <TextInput ref={input} type="search" autoComplete="off" spellCheck={false}
            placeholder={placeholder} value={query} onChange={event => setQuery(event.target.value)} />
        </Field>
        <div className="visible-row-actions">
          <span className="muted-text" aria-live="polite" aria-atomic="true">
            {matches.length} of {rows.length} shown
          </span>
          <Button type="button" variant="ghost" disabled={!query} onClick={() => {
            setQuery("");
            input.current?.focus();
          }}>Clear filter</Button>
        </div>
      </div>
      {matches.length ? children(matches) : <p>No matches. Try another term or clear the filter.</p>}
    </>
  );
}
