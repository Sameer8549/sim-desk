export type MaskableHolder = {
  id: string;
  name: string;
  employeeId: string;
  department: string;
  designation: string | null;
  mobile: string;
};

export type MaskableAsset = {
  id: string;
  type: "SIM" | "MOBILE";
  status: string;
  number: string | null;
  iccid: string | null;
  operator: string | null;
  plan: string | null;
  charge: unknown;
  device: string | null;
  imei: string | null;
  serial: string | null;
  purchaseDate: string | null;
  registeredAt: Date;
  department: string | null;
  holderId: string | null;
  holder?: MaskableHolder | null;
  issuedAt: Date | null;
  dueDate: Date | null;
};

/** Masks a 10-digit mobile number to the store.ts format: "98450 ••• 201". */
export function maskNumber(value: string | null | undefined): string | null {
  if (!value) return null;
  if (value.length === 10) {
    return `${value.slice(0, 5)} ••• ${value.slice(7)}`;
  }
  if (value.length > 4) {
    return `${value.slice(0, 2)}${"•".repeat(value.length - 4)}${value.slice(-2)}`;
  }
  return "•".repeat(value.length);
}

/** Masks a 15-digit IMEI to the store.ts format: "356938•••••2841". */
export function maskImei(value: string | null | undefined): string | null {
  if (!value) return null;
  if (value.length === 15) {
    return `${value.slice(0, 6)}•••••${value.slice(11)}`;
  }
  if (value.length > 4) {
    return `${value.slice(0, 3)}${"•".repeat(value.length - 6)}${value.slice(-3)}`;
  }
  return "•".repeat(value.length);
}

/** Masks an ICCID showing the first 6 and last 4 characters per docs/decisions.md. */
export function maskIccid(value: string | null | undefined): string | null {
  if (!value) return null;
  if (value.length <= 10) {
    return "•".repeat(value.length);
  }
  return `${value.slice(0, 6)}${"•".repeat(value.length - 10)}${value.slice(-4)}`;
}

/** Returns an Asset DTO with number, imei, iccid, and holder mobile masked by default. */
export function maskAssetResponse<T extends MaskableAsset>(asset: T) {
  return {
    id: asset.id,
    type: asset.type,
    status: asset.status,
    number: maskNumber(asset.number),
    iccid: maskIccid(asset.iccid),
    operator: asset.operator,
    plan: asset.plan,
    charge: asset.charge !== null && asset.charge !== undefined ? Number(asset.charge) : null,
    device: asset.device,
    imei: maskImei(asset.imei),
    serial: asset.serial,
    purchaseDate: asset.purchaseDate,
    registeredAt: asset.registeredAt.toISOString(),
    department: asset.department,
    holderId: asset.holderId,
    holder: asset.holder
      ? {
          id: asset.holder.id,
          name: asset.holder.name,
          employeeId: asset.holder.employeeId,
          department: asset.holder.department,
          designation: asset.holder.designation,
          mobile: maskNumber(asset.holder.mobile) ?? "",
        }
      : null,
    issuedAt: asset.issuedAt ? asset.issuedAt.toISOString() : null,
    dueDate: asset.dueDate ? asset.dueDate.toISOString() : null,
  };
}
