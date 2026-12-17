import { expect, it } from "vitest";
import { quietRefusal } from "./quiet-mentions";

const ada = { pubkey: "a".repeat(64), name: "Ada" },
  bea = { pubkey: "b".repeat(64), name: "Bea" };

it.each([
  [
    "a one-to-one DM's other member",
    [ada],
    { partner: ada.pubkey },
    "Ada already gets every message in this DM, so you can't name them without notifying them.",
  ],
  [
    "an agent the Solo toolbar sends to",
    [ada],
    { toolbar: [ada.pubkey] },
    "Ada is selected in the agent picker, so they'd be notified. Deselect them to name them without notifying them.",
  ],
  [
    "two toolbar agents",
    [ada, bea],
    { toolbar: [ada.pubkey, bea.pubkey] },
    "Ada and Bea are selected in the agent picker, so they'd be notified. Deselect them to name them without notifying them.",
  ],
  [
    "more than 32 people",
    Array.from({ length: 33 }, (_, i) => ({
      pubkey: i.toString(16).padStart(64, "0"),
      name: `P${i}`,
    })),
    {},
    "You can name up to 32 people without notifying them.",
  ],
  [
    "someone no one notifies anyway",
    [ada, bea],
    { partner: "c".repeat(64) },
    undefined,
  ],
])(
  "decides whether a quiet name can go to %s",
  (_, quiet, context, refusal) => {
    expect(quietRefusal(quiet, context)).toBe(refusal);
  },
);
