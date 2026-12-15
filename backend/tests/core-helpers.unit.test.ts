import { describe, expect, it } from "vitest";
import { extractIccid, normalizeLast10Digits } from "../src/bills/constants.js";
import { isValidLuhnImei } from "../src/lib/asset-validation.js";
import { maskAssetResponse, maskIccid, maskImei, maskNumber } from "../src/lib/masking.js";

describe("Core pure unit helpers (masking, Luhn IMEI, and MSISDN/ICCID matching)", () => {
  it("masks 10-digit numbers, 15-digit IMEIs, ICCIDs, and nested holder mobiles", () => {
    expect(maskNumber("9845018201")).toBe("98450 ••• 201");
    expect(maskNumber("123456")).toBe("12••56");
    expect(maskNumber("123")).toBe("•••");
    expect(maskNumber(null)).toBeNull();

    expect(maskImei("356938035642841")).toBe("356938•••••2841");
    expect(maskImei("1234")).toBe("••••");
    expect(maskImei(undefined)).toBeNull();

    expect(maskIccid("89911012000032000421")).toBe("899110••••••••••0421");
    expect(maskIccid("8991101200003200421")).toBe("899110•••••••••0421");
    expect(maskIccid("1234567890")).toBe("••••••••••");

    const dto = maskAssetResponse({
      id: "SIM-0421",
      type: "SIM",
      status: "ISSUED",
      number: "9845018201",
      iccid: "89911012000032000421",
      operator: "Airtel",
      plan: "Campus 299",
      charge: 299,
      device: null,
      imei: null,
      serial: null,
      purchaseDate: null,
      registeredAt: new Date("2026-12-01T00:00:00Z"),
      department: "B.Tech",
      holderId: "emp-1",
      holder: {
        id: "emp-1",
        name: "Asha Rao",
        employeeId: "HKBK-001",
        department: "B.Tech",
        designation: "Professor",
        mobile: "9900814738",
      },
      issuedAt: new Date("2026-12-02T00:00:00Z"),
      dueDate: new Date("2026-12-30T00:00:00Z"),
    });

    expect(dto.number).toBe("98450 ••• 201");
    expect(dto.iccid).toBe("899110••••••••••0421");
    expect(dto.holder?.mobile).toBe("99008 ••• 738");
  });

  it("validates 15-digit IMEIs with strict Luhn check-digit verification", () => {
    expect(isValidLuhnImei("356938035642843")).toBe(true);
    expect(isValidLuhnImei("490154203237518")).toBe(true);
    // Altered check digit fails Luhn
    expect(isValidLuhnImei("356938035642842")).toBe(false);
    // Wrong lengths or non-digits fail
    expect(isValidLuhnImei("35693803564284")).toBe(false);
    expect(isValidLuhnImei("3569380356428410")).toBe(false);
    expect(isValidLuhnImei("35693803564284A")).toBe(false);
    expect(isValidLuhnImei("")).toBe(false);
  });

  it("normalizes last-10 digits for billing matches while separating 19-20 digit ICCIDs", () => {
    expect(normalizeLast10Digits("9845018201")).toBe("9845018201");
    expect(normalizeLast10Digits("+91 98450-18201")).toBe("9845018201");
    expect(normalizeLast10Digits("09845018201")).toBe("9845018201");
    expect(normalizeLast10Digits("919845018201")).toBe("9845018201");
    expect(normalizeLast10Digits("98450182")).toBeNull();
    // ICCIDs must not falsely collapse into a 10-digit MSISDN
    expect(normalizeLast10Digits("89911012000032000421")).toBeNull();
    expect(extractIccid("8991-1012-0000-3200-0421")).toBe("89911012000032000421");
    expect(extractIccid("9845018201")).toBeNull();
  });
});
