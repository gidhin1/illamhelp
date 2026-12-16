import type { PeoplePager } from "@illamhelp/shared-types";
import { AppState } from "react-native";
import type { PeopleRelationship } from "./api";

export function watchContactSharing(
  people: Pick<PeoplePager<PeopleRelationship>, "load" | "cancel">,
  reload: () => Promise<void>,
  isWriting: () => boolean
): () => void {
  // A token rotation replaces the picker even during a submission. Prime the
  // new pager without resetting the form or overwriting the pending decision.
  if (isWriting()) void people.load();
  else void reload();

  const subscription = AppState.addEventListener("change", state => {
    if (state === "active" && !isWriting()) void reload();
  });
  return () => {
    people.cancel();
    subscription.remove();
  };
}
