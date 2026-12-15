export const PARSE_BILL_QUEUE = "parse-bill";
export interface ParseBillJobPayload {
  billId: string;
  actor?: string;
}
