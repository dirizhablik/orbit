import type { SavedAnswer } from "@/modules/assistant/domain/chat";

/**
 * An answer loaded from the saved chat: its text, and each plan's cards and misfits as plain text.
 * Nothing in it applies: it was checked against a calendar that may have changed since.
 */
export function SavedAnswerView({ answer }: { answer: SavedAnswer }) {
  const { note, lines, plans } = answer;
  return (
    <div className="grid gap-3 leading-[1.55]">
      {note && <p className="m-0 text-sm text-muted-foreground">{note}</p>}
      {lines.map((line, n) => (
        <p key={n} className="m-0">
          {line}
        </p>
      ))}
      {plans.map((plan, n) => (
        <div key={n} className="grid gap-2">
          {plan.name !== null && (
            <h3 className="m-0 text-[13px] font-semibold text-muted-foreground">{plan.name}</h3>
          )}
          {plan.cards.length > 0 && (
            <ul className="m-0 list-none p-0 text-sm">
              {plan.cards.map((card, i) => (
                <li key={i} className="border-t py-2.5">
                  <b className="font-semibold">{card.label}</b>
                  {card.detail && (
                    <small className="mt-0.5 block text-[13px] leading-[1.45] text-muted-foreground">
                      {card.detail}
                    </small>
                  )}
                </li>
              ))}
            </ul>
          )}
          {plan.misfits.length > 0 && (
            <div className="grid gap-1">
              <h3 className="m-0 text-[13px] font-semibold text-muted-foreground">
                Doesn&apos;t fit
              </h3>
              <ul className="m-0 grid list-none gap-1 p-0 text-[13px] text-muted-foreground">
                {plan.misfits.map((m, i) => (
                  <li key={i}>
                    <b className="font-semibold text-foreground">{m.title}</b>
                    {": "}
                    {m.why}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ))}
      {plans.some((p) => p.cards.length > 0) && (
        <p className="m-0 text-sm text-muted-foreground">Ask again to use this plan.</p>
      )}
    </div>
  );
}
