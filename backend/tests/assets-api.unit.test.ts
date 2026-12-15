import { AssetStatus, AssetType, PrismaClient } from "@prisma/client";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { isValidLuhnImei } from "../src/lib/asset-validation.js";
import { createOperatorUser } from "../src/scripts/user-create.js";

type HolderRow = {
  id: string;
  name: string;
  employeeId: string;
  department: string;
  designation: string | null;
  mobile: string;
};

type AssetRow = {
  id: string;
  type: AssetType;
  status: AssetStatus;
  number: string | null;
  iccid: string | null;
  operator: string | null;
  plan: string | null;
  charge: number | null;
  device: string | null;
  imei: string | null;
  serial: string | null;
  purchaseDate: string | null;
  registeredAt: Date;
  department: string | null;
  departmentId: string | null;
  holderId: string | null;
  holder: HolderRow | null;
  issuedAt: Date | null;
  dueDate: Date | null;
};

type AssignmentRow = {
  id: string;
  assetId: string;
  employeeId: string;
  issuedAt: Date;
  dueDate: Date | null;
  returnedAt: Date | null;
  lostAt: Date | null;
  damagedAt: Date | null;
  condition: string | null;
  note: string | null;
};

type LogRow = {
  id: string;
  ts: Date;
  action: string;
  assetId: string | null;
  assetRef: string;
  details: string;
  actor: string;
};

function createTransactionalAssetsStub(options: { failActivityLogOnAction?: string } = {}) {
  let seqId = 1;
  const nextId = (prefix: string) => `${prefix}-${seqId++}`;

  const holders: HolderRow[] = [
    {
      id: "P1",
      name: "Dr. Narayanaswamy Krishnamurthy",
      employeeId: "HKBK-EMP-00112",
      department: "Degree",
      designation: "Principal",
      mobile: "9900814738",
    },
    {
      id: "P2",
      name: "Rohit Gopalkrishna",
      employeeId: "HKBK-EMP-01842",
      department: "B.Tech",
      designation: "Assistant Professor",
      mobile: "7019254084",
    },
  ];

  const departments = [
    { id: "dept-1", name: "Degree" },
    { id: "dept-2", name: "B.Tech" },
    { id: "dept-3", name: "MBA" },
  ];

  let state = {
    operators: [] as Array<{
      id: string;
      email: string;
      name: string;
      passwordHash: string;
      createdAt: Date;
      updatedAt: Date;
    }>,
    sessions: [] as Array<{
      id: string;
      tokenHash: string;
      csrfToken: string;
      operatorId: string;
      expiresAt: Date;
      revokedAt: Date | null;
      createdAt: Date;
    }>,
    sequences: { SIM: 421, MOB: 192 } as Record<string, number>,
    assets: [
      {
        id: "SIM-0421",
        type: AssetType.SIM,
        status: AssetStatus.AVAILABLE,
        number: "9845018201",
        iccid: "89911012000032000421",
        operator: "Airtel",
        plan: "Campus 299",
        charge: 299,
        device: null,
        imei: null,
        serial: null,
        purchaseDate: null,
        registeredAt: new Date("2026-07-01T09:00:00Z"),
        department: "B.Tech",
        departmentId: "dept-2",
        holderId: null,
        holder: null,
        issuedAt: null,
        dueDate: null,
      },
      {
        id: "SIM-0419",
        type: AssetType.SIM,
        status: AssetStatus.ISSUED,
        number: "9900814738",
        iccid: "89911012000032000419",
        operator: "Airtel",
        plan: "Education 399",
        charge: 399,
        device: null,
        imei: null,
        serial: null,
        purchaseDate: null,
        registeredAt: new Date("2026-06-20T09:00:00Z"),
        department: "Degree",
        departmentId: "dept-1",
        holderId: "P1",
        holder: holders[0]!,
        issuedAt: new Date("2026-11-01T09:00:00Z"),
        dueDate: new Date("2026-12-30T09:00:00Z"),
      },
      {
        id: "SIM-0398",
        type: AssetType.SIM,
        status: AssetStatus.ISSUED,
        number: "7019254084",
        iccid: "89911012000032000398",
        operator: "Jio",
        plan: "Campus 299",
        charge: 299,
        device: null,
        imei: null,
        serial: null,
        purchaseDate: null,
        registeredAt: new Date("2026-05-10T09:00:00Z"),
        department: "B.Tech",
        departmentId: "dept-2",
        holderId: "P2",
        holder: holders[1]!,
        issuedAt: new Date("2026-10-10T09:00:00Z"),
        dueDate: new Date("2026-12-01T09:00:00Z"),
      },
      {
        id: "SIM-0362",
        type: AssetType.SIM,
        status: AssetStatus.LOST,
        number: "6362038917",
        iccid: "89911012000032000362",
        operator: "BSNL",
        plan: "Institution 349",
        charge: 349,
        device: null,
        imei: null,
        serial: null,
        purchaseDate: null,
        registeredAt: new Date("2026-02-15T09:00:00Z"),
        department: "B.Tech",
        departmentId: "dept-2",
        holderId: null,
        holder: null,
        issuedAt: null,
        dueDate: null,
      },
      {
        id: "MOB-0192",
        type: AssetType.MOBILE,
        status: AssetStatus.DAMAGED,
        number: null,
        iccid: null,
        operator: null,
        plan: null,
        charge: 18900,
        device: "Samsung Galaxy A55 5G",
        imei: "356938035642841",
        serial: "R58W31ABC2X",
        purchaseDate: "2025-07-04",
        registeredAt: new Date("2026-07-04T09:00:00Z"),
        department: "MBA",
        departmentId: "dept-3",
        holderId: "P2",
        holder: holders[1]!,
        issuedAt: new Date("2026-08-01T09:00:00Z"),
        dueDate: null,
      },
    ] as AssetRow[],
    assignments: [
      {
        id: "a-sim-0419",
        assetId: "SIM-0419",
        employeeId: "P1",
        issuedAt: new Date("2026-11-01T09:00:00Z"),
        dueDate: new Date("2026-12-30T09:00:00Z"),
        returnedAt: null,
        lostAt: null,
        damagedAt: null,
        condition: null,
        note: null,
      },
      {
        id: "a-sim-0398",
        assetId: "SIM-0398",
        employeeId: "P2",
        issuedAt: new Date("2026-10-10T09:00:00Z"),
        dueDate: new Date("2026-12-01T09:00:00Z"),
        returnedAt: null,
        lostAt: null,
        damagedAt: null,
        condition: null,
        note: null,
      },
    ] as AssignmentRow[],
    activityLogs: [
      {
        id: "log-init-1",
        ts: new Date("2026-07-01T09:00:00Z"),
        action: "SIM created",
        assetId: "SIM-0421",
        assetRef: "SIM-0421",
        details: "Airtel Campus 299",
        actor: "Admin office",
      },
    ] as LogRow[],
  };

  function matchesAssetWhere(asset: AssetRow, where?: Record<string, unknown>): boolean {
    if (!where) return true;
    const andConds = (where.AND as Array<Record<string, unknown>> | undefined) ?? [where];
    for (const cond of andConds) {
      if (cond.type && asset.type !== cond.type) return false;
      if (cond.status) {
        if (typeof cond.status === "string" && asset.status !== cond.status) return false;
        if (
          typeof cond.status === "object" &&
          Array.isArray((cond.status as { in?: string[] }).in) &&
          !(cond.status as { in: string[] }).in.includes(asset.status)
        ) {
          return false;
        }
      }
      if (cond.operator && typeof cond.operator === "object") {
        const allowed = (cond.operator as { in?: string[] }).in ?? [];
        if (!asset.operator || !allowed.includes(asset.operator)) return false;
      }
      if (cond.holder && typeof cond.holder === "object") {
        const holderOr = (cond.holder as { OR?: Array<Record<string, { contains?: string }>> }).OR;
        if (holderOr) {
          const term = (
            holderOr[0]?.name?.contains ??
            holderOr[1]?.employeeId?.contains ??
            ""
          ).toLowerCase();
          if (!asset.holder) return false;
          const matchesHolder =
            asset.holder.name.toLowerCase().includes(term) ||
            asset.holder.employeeId.toLowerCase().includes(term);
          if (!matchesHolder) return false;
        }
      }
      for (const dateField of ["registeredAt", "issuedAt"] as const) {
        const range = cond[dateField] as { gte?: Date; lte?: Date } | undefined;
        if (range) {
          const val = asset[dateField];
          if (!val) return false;
          if (range.gte && val < range.gte) return false;
          if (range.lte && val > range.lte) return false;
        }
      }
      if (cond.OR && Array.isArray(cond.OR)) {
        const orList = cond.OR as Array<Record<string, unknown>>;
        const isDeptFilter = orList.some(
          (x) =>
            "holder" in x &&
            typeof x.holder === "object" &&
            x.holder !== null &&
            "department" in x.holder,
        );
        if (isDeptFilter) {
          const depts = ((orList[0] as { holder?: { department?: { in?: string[] } } })?.holder
            ?.department?.in ?? []) as string[];
          const effDept = asset.holder?.department ?? asset.department ?? "";
          if (!depts.includes(effDept)) return false;
        } else {
          const first = orList[0] as { id?: { contains?: string } };
          const q = (first.id?.contains ?? "").toLowerCase();
          if (q) {
            const hay = [
              asset.id,
              asset.number,
              asset.iccid,
              asset.imei,
              asset.device,
              asset.operator,
              asset.plan,
              asset.department,
              asset.holder?.name,
              asset.holder?.employeeId,
            ]
              .filter(Boolean)
              .join(" ")
              .toLowerCase();
            if (!hay.includes(q)) return false;
          }
        }
      }
    }
    return true;
  }

  function makeClient(db: typeof state) {
    const client = {
      operator: {
        findUnique: async ({ where }: { where: { email?: string; id?: string } }) =>
          db.operators.find((o) => (where.email ? o.email === where.email : o.id === where.id)) ??
          null,
        create: async ({
          data,
        }: {
          data: { email: string; name: string; passwordHash: string };
        }) => {
          const op = { id: nextId("op"), ...data, createdAt: new Date(), updatedAt: new Date() };
          db.operators.push(op);
          return op;
        },
      },
      operatorSession: {
        create: async ({
          data,
        }: {
          data: { tokenHash: string; csrfToken: string; operatorId: string; expiresAt: Date };
        }) => {
          const s = { id: nextId("sess"), ...data, revokedAt: null, createdAt: new Date() };
          db.sessions.push(s);
          return s;
        },
        findUnique: async ({ where }: { where: { tokenHash: string } }) => {
          const s = db.sessions.find((x) => x.tokenHash === where.tokenHash);
          if (!s) return null;
          return { ...s, operator: db.operators.find((o) => o.id === s.operatorId)! };
        },
      },
      department: {
        findUnique: async ({ where }: { where: { name: string } }) =>
          departments.find((d) => d.name === where.name) ?? null,
      },
      asset: {
        findUnique: async ({
          where,
        }: {
          where: { id?: string; number?: string; iccid?: string; imei?: string };
        }) =>
          db.assets.find((a) => {
            if (where.id) return a.id === where.id;
            if (where.number) return a.number === where.number;
            if (where.iccid) return a.iccid === where.iccid;
            if (where.imei) return a.imei === where.imei;
            return false;
          }) ?? null,
        findMany: async ({
          where,
          orderBy,
          skip = 0,
          take = 50,
        }: {
          where?: Record<string, unknown>;
          orderBy?: Array<Record<string, "asc" | "desc">>;
          skip?: number;
          take?: number;
        } = {}) => {
          const filtered = db.assets.filter((a) => matchesAssetWhere(a, where));
          if (orderBy && orderBy.length > 0) {
            const firstSort = orderBy[0]!;
            const [field, dir] = Object.entries(firstSort)[0]!;
            filtered.sort((a, b) => {
              const av = a[field as keyof AssetRow];
              const bv = b[field as keyof AssetRow];
              if (av === bv) return a.id.localeCompare(b.id);
              if (av === null || av === undefined) return 1;
              if (bv === null || bv === undefined) return -1;
              const cmp =
                av instanceof Date && bv instanceof Date
                  ? av.getTime() - bv.getTime()
                  : String(av).localeCompare(String(bv));
              return dir === "asc" ? cmp : -cmp;
            });
          }
          return filtered.slice(skip, skip + take);
        },
        count: async ({ where }: { where?: Record<string, unknown> } = {}) =>
          db.assets.filter((a) => matchesAssetWhere(a, where)).length,
        create: async ({ data }: { data: Record<string, unknown> }) => {
          const row: AssetRow = {
            id: data.id as string,
            type: data.type as AssetType,
            status: data.status as AssetStatus,
            number: (data.number as string | null) ?? null,
            iccid: (data.iccid as string | null) ?? null,
            operator: (data.operator as string | null) ?? null,
            plan: (data.plan as string | null) ?? null,
            charge: (data.charge as number | null) ?? null,
            device: (data.device as string | null) ?? null,
            imei: (data.imei as string | null) ?? null,
            serial: (data.serial as string | null) ?? null,
            purchaseDate: (data.purchaseDate as string | null) ?? null,
            registeredAt: data.registeredAt as Date,
            department: (data.department as string | null) ?? null,
            departmentId: (data.departmentId as string | null) ?? null,
            holderId: null,
            holder: null,
            issuedAt: null,
            dueDate: null,
          };
          db.assets.push(row);
          return row;
        },
        update: async ({
          where,
          data,
        }: {
          where: { id: string };
          data: Record<string, unknown>;
        }) => {
          const row = db.assets.find((a) => a.id === where.id)!;
          if ("status" in data) row.status = data.status as AssetStatus;
          if ("holderId" in data) {
            row.holderId = data.holderId as string | null;
            row.holder = row.holderId ? (holders.find((h) => h.id === row.holderId) ?? null) : null;
          }
          if ("issuedAt" in data) row.issuedAt = data.issuedAt as Date | null;
          if ("dueDate" in data) row.dueDate = data.dueDate as Date | null;
          return row;
        },
      },
      assignment: {
        updateMany: async ({
          where,
          data,
        }: {
          where: { assetId: string; returnedAt: null; lostAt?: null; damagedAt?: null };
          data: Partial<AssignmentRow>;
        }) => {
          let count = 0;
          for (const a of db.assignments) {
            if (a.assetId !== where.assetId || a.returnedAt !== null) continue;
            if (where.lostAt === null && a.lostAt !== null) continue;
            if (where.damagedAt === null && a.damagedAt !== null) continue;
            Object.assign(a, data);
            count++;
          }
          return { count };
        },
      },
      activityLog: {
        findMany: async ({ where }: { where?: { assetId?: string } } = {}) =>
          db.activityLogs.filter((l) => (where?.assetId ? l.assetId === where.assetId : true)),
        create: async ({ data }: { data: Omit<LogRow, "id" | "ts"> }) => {
          if (options.failActivityLogOnAction === data.action) {
            throw new Error(`Simulated ActivityLog failure for ${data.action}`);
          }
          const row: LogRow = {
            id: nextId("log"),
            ts: new Date(),
            action: data.action,
            assetId: data.assetId ?? null,
            assetRef: data.assetRef ?? "—",
            details: data.details,
            actor: data.actor,
          };
          db.activityLogs.push(row);
          return row;
        },
      },
      $queryRaw: async (_strings: TemplateStringsArray, prefix: string) => {
        db.sequences[prefix] = (db.sequences[prefix] ?? 0) + 1;
        return [{ lastVal: db.sequences[prefix] }];
      },
      $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
        const snapshot: typeof state = {
          ...db,
          sequences: { ...db.sequences },
          assets: db.assets.map((a) => ({ ...a })),
          assignments: db.assignments.map((a) => ({ ...a })),
          activityLogs: db.activityLogs.map((l) => ({ ...l })),
        };
        const txClient = makeClient(snapshot);
        const result = await fn(txClient);
        state = snapshot;
        Object.assign(db, snapshot);
        return result;
      },
    };
    return client;
  }

  return {
    prisma: makeClient(state) as unknown as PrismaClient,
    getState: () => state,
  };
}

async function loginHelper(
  app: Awaited<ReturnType<typeof buildApp>>,
  prisma: PrismaClient,
): Promise<{ cookie: string; csrfToken: string }> {
  await createOperatorUser(prisma, {
    email: "assets@hkbk.edu.in",
    name: "Operator desk",
    password: "StrongPassword123!",
  });
  const login = await app.inject({
    method: "POST",
    url: "/auth/login",
    payload: { email: "assets@hkbk.edu.in", password: "StrongPassword123!" },
  });
  const cookie = (login.headers["set-cookie"] as string).split(";")[0]!;
  const { csrfToken } = login.json() as { csrfToken: string };
  return { cookie, csrfToken };
}

describe("assets API", () => {
  const appsToClose: Array<{ close: () => Promise<void> }> = [];
  const env = parseEnv({
    NODE_ENV: "test",
    DATABASE_URL: "postgresql://simdesk@localhost:5432/simdesk",
    CORS_ORIGIN: "http://localhost:8443",
    APP_URL: "http://localhost:8443",
  });

  afterEach(async () => {
    while (appsToClose.length > 0) {
      const app = appsToClose.pop();
      if (app) await app.close();
    }
  });

  it("validates Luhn IMEI helper", () => {
    expect(isValidLuhnImei("862349045671078")).toBe(true);
    expect(isValidLuhnImei("862349045671079")).toBe(false);
    expect(isValidLuhnImei("12345")).toBe(false);
  });

  it("registers SIM and Mobile assets, enforces validation & 409 duplicate checks, and supports duplicate-check", async () => {
    const { prisma, getState } = createTransactionalAssetsStub();
    const app = await buildApp({
      env,
      prisma,
      checkDb: async () => ({ ok: true, latencyMs: 1 }),
    });
    appsToClose.push(app);
    const { cookie, csrfToken } = await loginHelper(app, prisma);

    // Invalid 9-digit number rejected
    const badSim = await app.inject({
      method: "POST",
      url: "/assets",
      headers: { cookie, "x-csrf-token": csrfToken },
      payload: {
        type: "SIM",
        number: "984501820",
        iccid: "89911012000032000999",
        operator: "Airtel",
        plan: "Campus 299",
        charge: 299,
        registrationDate: "2026-12-15",
      },
    });
    expect(badSim.statusCode).toBe(400);

    // Invalid Luhn IMEI rejected
    const badMobile = await app.inject({
      method: "POST",
      url: "/assets",
      headers: { cookie, "x-csrf-token": csrfToken },
      payload: {
        type: "MOBILE",
        device: "Pixel 9",
        imei: "356938035642842",
        purchaseDate: "2026-12-15",
      },
    });
    expect(badMobile.statusCode).toBe(400);

    // Valid SIM registration allocates SIM-0422 and logs "SIM created"
    const simRes = await app.inject({
      method: "POST",
      url: "/assets",
      headers: { cookie, "x-csrf-token": csrfToken },
      payload: {
        type: "SIM",
        number: "9845099999",
        iccid: "89911012000032000999",
        operator: "Jio",
        plan: "Campus 499",
        charge: 499,
        registrationDate: "2026-12-15",
        status: "Available",
      },
    });
    expect(simRes.statusCode).toBe(201);
    expect(simRes.json().asset.id).toBe("SIM-0422");
    expect(simRes.json().asset.number).toBe("98450 ••• 999");

    // Valid Mobile registration with optional purchase charge allocates MOB-0193
    const mobRes = await app.inject({
      method: "POST",
      url: "/assets",
      headers: { cookie, "x-csrf-token": csrfToken },
      payload: {
        type: "Mobile",
        device: "Pixel 9a",
        imei: "356938035642841".replace("41", "41") === "356938035642841" ? "862349045671078" : "",
        serial: "PX9A001",
        purchaseDate: "2026-12-15",
        charge: 45999,
      },
    });
    expect(mobRes.statusCode).toBe(201);
    expect(mobRes.json().asset.id).toBe("MOB-0193");
    expect(mobRes.json().asset.charge).toBe(45999);

    // Duplicate checks: GET /assets/duplicate-check & 409 on POST /assets
    const dupCheckHit = await app.inject({
      method: "GET",
      url: "/assets/duplicate-check?field=iccid&value=89911012000032000999",
      headers: { cookie },
    });
    expect(dupCheckHit.statusCode).toBe(200);
    expect(dupCheckHit.json().duplicate).toBe(true);
    expect(dupCheckHit.json().asset.id).toBe("SIM-0422");
    expect(dupCheckHit.json().asset.number).toBe("98450 ••• 999");

    const dupCheckMiss = await app.inject({
      method: "GET",
      url: "/assets/duplicate-check?field=number&value=9000000000",
      headers: { cookie },
    });
    expect(dupCheckMiss.statusCode).toBe(200);
    expect(dupCheckMiss.json()).toEqual({ duplicate: false, asset: null });

    const dupNumber409 = await app.inject({
      method: "POST",
      url: "/assets",
      headers: { cookie, "x-csrf-token": csrfToken },
      payload: {
        type: "SIM",
        number: "9845099999",
        iccid: "89911012000032000888",
        operator: "Airtel",
        plan: "Campus 299",
        charge: 299,
        registrationDate: "2026-12-15",
      },
    });
    expect(dupNumber409.statusCode).toBe(409);
    expect(dupNumber409.json().duplicateAssetId).toBe("SIM-0422");

    const dupImei409 = await app.inject({
      method: "POST",
      url: "/assets",
      headers: { cookie, "x-csrf-token": csrfToken },
      payload: {
        type: "MOBILE",
        device: "Duplicate Phone",
        imei: "862349045671078",
        purchaseDate: "2026-12-15",
      },
    });
    expect(dupImei409.statusCode).toBe(409);
    expect(dupImei409.json().duplicateAssetId).toBe("MOB-0193");

    expect(
      getState().activityLogs.some((l) => l.action === "SIM created" && l.assetId === "SIM-0422"),
    ).toBe(true);
    expect(
      getState().activityLogs.some(
        (l) => l.action === "Mobile registered" && l.assetId === "MOB-0193",
      ),
    ).toBe(true);
  });

  it("supports all GET /assets filter combinations, sorting, pagination, GET /assets/:id, and GET /assets/:id/qr.png", async () => {
    const { prisma } = createTransactionalAssetsStub();
    const app = await buildApp({
      env,
      prisma,
      checkDb: async () => ({ ok: true, latencyMs: 1 }),
    });
    appsToClose.push(app);
    const { cookie } = await loginHelper(app, prisma);

    // "Lost or damaged" returns SIM-0362 (LOST) and MOB-0192 (DAMAGED)
    const lostOrDamaged = await app.inject({
      method: "GET",
      url: "/assets?status=Lost%20or%20damaged",
      headers: { cookie },
    });
    expect(lostOrDamaged.statusCode).toBe(200);
    expect(lostOrDamaged.json().total).toBe(2);
    expect(
      lostOrDamaged
        .json()
        .assets.map((a: { id: string }) => a.id)
        .sort(),
    ).toEqual(["MOB-0192", "SIM-0362"]);

    // Filter by type + department + operator + employee + issue date range
    const combo = await app.inject({
      method: "GET",
      url: "/assets?type=SIM&status=Issued&department=B.Tech,MBA&operator=Jio&employee=Rohit&dateType=issue&dateFrom=2026-10-01&dateTo=2026-10-31",
      headers: { cookie },
    });
    expect(combo.statusCode).toBe(200);
    expect(combo.json().total).toBe(1);
    expect(combo.json().assets[0].id).toBe("SIM-0398");

    // Filter by registration date range + search by model/IMEI/holder
    const regSearch = await app.inject({
      method: "GET",
      url: "/assets?type=MOBILE&dateType=registration&dateFrom=2026-07-01&dateTo=2026-07-31&q=Galaxy",
      headers: { cookie },
    });
    expect(regSearch.statusCode).toBe(200);
    expect(regSearch.json().total).toBe(1);
    expect(regSearch.json().assets[0].id).toBe("MOB-0192");

    // Pagination + sort
    const page1 = await app.inject({
      method: "GET",
      url: "/assets?sortBy=id&sortDir=asc&page=1&limit=2",
      headers: { cookie },
    });
    expect(page1.statusCode).toBe(200);
    expect(page1.json().total).toBe(5);
    expect(page1.json().totalPages).toBe(3);
    expect(page1.json().assets.map((a: { id: string }) => a.id)).toEqual(["MOB-0192", "SIM-0362"]);

    // GET /assets/:id includes holder, history, and qrUrl
    const detail = await app.inject({
      method: "GET",
      url: "/assets/SIM-0421",
      headers: { cookie },
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().qrUrl).toBe("http://localhost:8443/s/SIM-0421");
    expect(detail.json().history).toHaveLength(1);

    // Custom PUBLIC_APP_URL overrides APP_URL for qrUrl and refuses localhost in production
    const prodCustomApp = await buildApp({
      env: parseEnv({
        NODE_ENV: "production",
        DATABASE_URL: "postgresql://simdesk@localhost:5432/simdesk",
        PUBLIC_APP_URL: "https://simdesk.hkbk.edu/",
      }),
      prisma,
      checkDb: async () => ({ ok: true, latencyMs: 1 }),
    });
    appsToClose.push(prodCustomApp);
    const prodDetail = await prodCustomApp.inject({
      method: "GET",
      url: "/assets/SIM-0421",
      headers: { cookie },
    });
    expect(prodDetail.statusCode).toBe(200);
    expect(prodDetail.json().qrUrl).toBe("https://simdesk.hkbk.edu/s/SIM-0421");
    expect(() =>
      parseEnv({
        NODE_ENV: "production",
        DATABASE_URL: "postgresql://simdesk@localhost:5432/simdesk",
      }),
    ).toThrow(/PUBLIC_APP_URL/);
    expect(() =>
      parseEnv({
        NODE_ENV: "production",
        DATABASE_URL: "postgresql://simdesk@localhost:5432/simdesk",
        PUBLIC_APP_URL: "http://localhost:8443",
      }),
    ).toThrow(/localhost/i);

    // GET /assets/:id/qr.png returns valid PNG binary
    const qrPng = await app.inject({
      method: "GET",
      url: "/assets/SIM-0421/qr.png",
      headers: { cookie },
    });
    expect(qrPng.statusCode).toBe(200);
    expect(qrPng.headers["content-type"]).toBe("image/png");
    expect(qrPng.rawPayload.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  });

  it("handles PATCH /assets/:id/status and POST /assets/:id/return with ActivityLog", async () => {
    const { prisma, getState } = createTransactionalAssetsStub();
    const app = await buildApp({
      env,
      prisma,
      checkDb: async () => ({ ok: true, latencyMs: 1 }),
    });
    appsToClose.push(app);
    const { cookie, csrfToken } = await loginHelper(app, prisma);

    // Lost without reason returns 400
    const missingReason = await app.inject({
      method: "PATCH",
      url: "/assets/SIM-0419/status",
      headers: { cookie, "x-csrf-token": csrfToken },
      payload: { status: "Lost", reason: "   " },
    });
    expect(missingReason.statusCode).toBe(400);

    // Marking Lost preserves holderId and logs Status changed
    const markLost = await app.inject({
      method: "PATCH",
      url: "/assets/SIM-0419/status",
      headers: { cookie, "x-csrf-token": csrfToken },
      payload: { status: "Lost", reason: "Reported missing by holder" },
    });
    expect(markLost.statusCode).toBe(200);
    expect(markLost.json().asset.status).toBe("LOST");
    expect(markLost.json().asset.holderId).toBe("P1");

    // Marking Available clears holderId, issuedAt, dueDate
    const markAvailable = await app.inject({
      method: "PATCH",
      url: "/assets/SIM-0419/status",
      headers: { cookie, "x-csrf-token": csrfToken },
      payload: { status: "Available", reason: "Found at reception" },
    });
    expect(markAvailable.statusCode).toBe(200);
    expect(markAvailable.json().asset.status).toBe("AVAILABLE");
    expect(markAvailable.json().asset.holderId).toBeNull();
    expect(markAvailable.json().asset.issuedAt).toBeNull();

    // POST /assets/:id/return rejects non-ISSUED asset with 409
    const badReturn = await app.inject({
      method: "POST",
      url: "/assets/SIM-0421/return",
      headers: { cookie, "x-csrf-token": csrfToken },
      payload: {},
    });
    expect(badReturn.statusCode).toBe(409);

    // POST /assets/:id/return returns ISSUED SIM-0398 to AVAILABLE and logs "Returned"
    const goodReturn = await app.inject({
      method: "POST",
      url: "/assets/SIM-0398/return",
      headers: { cookie, "x-csrf-token": csrfToken },
      payload: { note: "Returned in person" },
    });
    expect(goodReturn.statusCode).toBe(200);
    expect(goodReturn.json().asset.status).toBe("AVAILABLE");
    expect(goodReturn.json().asset.holderId).toBeNull();

    expect(
      getState().activityLogs.some(
        (l) =>
          l.action === "Returned" &&
          l.assetId === "SIM-0398" &&
          l.details.includes("Rohit Gopalkrishna"),
      ),
    ).toBe(true);
  });

  it("rolls back registration, status change, and return when ActivityLog insert fails", async () => {
    for (const failAction of ["SIM created", "Status changed", "Returned"] as const) {
      const { prisma, getState } = createTransactionalAssetsStub({
        failActivityLogOnAction: failAction,
      });
      const app = await buildApp({
        env,
        prisma,
        checkDb: async () => ({ ok: true, latencyMs: 1 }),
      });
      appsToClose.push(app);
      const { cookie, csrfToken } = await loginHelper(app, prisma);
      const beforeAssetsCount = getState().assets.length;
      const beforeSeq = getState().sequences.SIM;

      if (failAction === "SIM created") {
        const res = await app.inject({
          method: "POST",
          url: "/assets",
          headers: { cookie, "x-csrf-token": csrfToken },
          payload: {
            type: "SIM",
            number: "9845077777",
            iccid: "89911012000032000777",
            operator: "Airtel",
            plan: "Campus 299",
            charge: 299,
            registrationDate: "2026-12-15",
          },
        });
        expect(res.statusCode).toBe(500);
        expect(getState().assets.length).toBe(beforeAssetsCount);
        expect(getState().sequences.SIM).toBe(beforeSeq);
      } else if (failAction === "Status changed") {
        const res = await app.inject({
          method: "PATCH",
          url: "/assets/SIM-0419/status",
          headers: { cookie, "x-csrf-token": csrfToken },
          payload: { status: "Lost", reason: "Should rollback" },
        });
        expect(res.statusCode).toBe(500);
        expect(getState().assets.find((a) => a.id === "SIM-0419")?.status).toBe(AssetStatus.ISSUED);
      } else {
        const res = await app.inject({
          method: "POST",
          url: "/assets/SIM-0398/return",
          headers: { cookie, "x-csrf-token": csrfToken },
          payload: {},
        });
        expect(res.statusCode).toBe(500);
        const sim398 = getState().assets.find((a) => a.id === "SIM-0398");
        expect(sim398?.status).toBe(AssetStatus.ISSUED);
        expect(sim398?.holderId).toBe("P2");
      }
    }
  });
});
