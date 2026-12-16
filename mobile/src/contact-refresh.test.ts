import { PeoplePager } from "@illamhelp/shared-types";
import { expect, it, vi } from "vitest";
import { watchContactSharing } from "./contact-refresh";

const app = vi.hoisted(() => ({ change: (_state: string) => {}, remove: vi.fn() }));
vi.mock("react-native", () => ({
  AppState: {
    addEventListener: (_event: string, change: (state: string) => void) => {
      app.change = change;
      return { remove: app.remove };
    }
  }
}));

it("loads the replacement contact picker during a submission without resetting the decision", async () => {
  let writing = false;
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const previous = new PeoplePager(async () => {
    await pending;
    return { items: [{ id: "old" }], nextCursor: null };
  }, row => row.id);
  const stop = watchContactSharing(previous, () => previous.load(), () => writing);
  expect(previous.snapshot().loading).toBe(true);

  writing = true;
  stop();
  const current = new PeoplePager(async () => ({
    items: [{ id: "accepted" }], nextCursor: "next"
  }), row => row.id);
  const reload = vi.fn(async () => current.load());
  const close = watchContactSharing(current, reload, () => writing);
  app.change("active");
  finish();
  await vi.waitFor(() => expect(current.snapshot().loaded).toBe(true));
  expect(previous.snapshot().items).toEqual([]);
  expect(current.snapshot()).toMatchObject({ items: [{ id: "accepted" }], nextCursor: "next" });
  expect(reload).not.toHaveBeenCalled();

  writing = false;
  app.change("active");
  expect(reload).toHaveBeenCalledOnce();
  close();
  expect(app.remove).toHaveBeenCalledTimes(2);
});
