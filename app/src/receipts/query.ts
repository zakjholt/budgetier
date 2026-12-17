// Gmail's search for receipts and refunds, from any store. Shared by the app
// and the self-hosted Gmail helper (server/), so both look for the same mail.

export function receiptQuery(afterSeconds: number | null) {
  const when = afterSeconds ? `after:${afterSeconds}` : 'newer_than:90d';
  return `${when} -in:chats -in:spam -in:trash (category:purchases OR subject:(order OR ordered OR receipt OR invoice OR purchase OR refund OR payment OR confirmation OR booking OR reservation))`;
}

/** Whether a search is exactly the receipt search, for any start time. */
export function isReceiptQuery(q: string) {
  if (q === receiptQuery(null)) return true;
  const after = /^after:(\d{1,12}) /.exec(q);
  return !!after && q === receiptQuery(Number(after[1]));
}
