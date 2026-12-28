import { staffTools } from "@illamhelp/shared-types/messages/staffTools";
import { useRef, useState, type ReactNode } from "react";
import { Button, Field, TextInput } from "./primitives";

interface VisibleRowsProps<T> {
  rows: T[];
  label: string;
  hint: string;
  // Explicitly select displayed values. Audit records also carry private metadata.
  fields: (row: T) => string[];
  children: (matches: T[]) => ReactNode;
}

export function VisibleRows<T>(props: VisibleRowsProps<T>) {
  return props.rows.length < 5 ? props.children(props.rows) : <FilteredRows {...props} />;
}

function FilteredRows<T>({ rows, label, hint, fields, children }: VisibleRowsProps<T>) {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const term = query.trim().toLowerCase();
  const matches = term
    ? rows.filter(row => fields(row).some(value => value.toLowerCase().includes(term)))
    : rows;

  return (
    <>
      <div className="visible-row-filter">
        <Field label={label} hint={hint}>
          <TextInput ref={input} type="search" autoComplete="off" spellCheck={false}
            value={query} onChange={event => setQuery(event.target.value)} />
        </Field>
        <div className="visible-row-actions">
          <span className="muted-text" aria-live="polite" aria-atomic="true">
            {staffTools.visible({ shown: matches.length, count: rows.length })}
          </span>
          <Button type="button" variant="ghost" disabled={!query} onClick={() => {
            setQuery("");
            input.current?.focus();
          }}>{staffTools.clear}</Button>
        </div>
      </div>
      {matches.length ? children(matches) : <p>{staffTools.noMatches}</p>}
    </>
  );
}
