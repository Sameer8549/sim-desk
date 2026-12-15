import { AssetStatus, AssetType, PrismaClient } from "@prisma/client";

const DAY_MS = 86_400_000;

/** Seeds the PostgreSQL database with data matching seedDB() in frontend/src/lib/store.ts. */
export async function seedDatabase(prisma: PrismaClient): Promise<void> {
  const now = Date.now();
  const daysAgo = (days: number) => new Date(now - days * DAY_MS);
  const daysFromNow = (days: number) => new Date(now + days * DAY_MS);

  await prisma.$transaction(async (tx) => {
    const departmentNames = ["Degree", "B.Tech", "MBA", "PU", "BBA", "Others"];
    const deptByName = new Map<string, string>();
    for (const name of departmentNames) {
      const dept = await tx.department.upsert({
        where: { name },
        update: {},
        create: { name },
      });
      deptByName.set(name, dept.id);
    }

    const employees = [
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
      {
        id: "P3",
        name: "Sanjana Krishnamurthy",
        employeeId: "HKBK-EMP-00977",
        department: "MBA",
        designation: "Lecturer",
        mobile: "8073149552",
      },
      {
        id: "P4",
        name: "Ananya Venkatesh",
        employeeId: "HKBK-EMP-01310",
        department: "PU",
        designation: "Lecturer",
        mobile: "9448100123",
      },
    ];

    for (const emp of employees) {
      await tx.employee.upsert({
        where: { employeeId: emp.employeeId },
        update: {
          name: emp.name,
          department: emp.department,
          departmentId: deptByName.get(emp.department) ?? null,
          designation: emp.designation,
          mobile: emp.mobile,
        },
        create: {
          id: emp.id,
          name: emp.name,
          employeeId: emp.employeeId,
          department: emp.department,
          departmentId: deptByName.get(emp.department) ?? null,
          designation: emp.designation,
          mobile: emp.mobile,
        },
      });
    }

    const assets = [
      {
        id: "SIM-0421",
        type: AssetType.SIM,
        status: AssetStatus.AVAILABLE,
        number: "9845018201",
        iccid: "89911012000032000421",
        operator: "Airtel",
        plan: "Campus 299",
        charge: 299,
        department: "B.Tech",
        registeredAt: daysAgo(160),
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
        department: "Degree",
        holderId: "P1",
        issuedAt: daysAgo(40),
        dueDate: daysFromNow(20),
        registeredAt: daysAgo(170),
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
        department: "B.Tech",
        holderId: "P2",
        issuedAt: daysAgo(60),
        dueDate: daysAgo(4),
        registeredAt: daysAgo(200),
      },
      {
        id: "SIM-0381",
        type: AssetType.SIM,
        status: AssetStatus.INACTIVE,
        number: "8073149552",
        iccid: "89911012000032000381",
        operator: "Vi",
        plan: "Paused",
        charge: 0,
        department: "MBA",
        holderId: "P3",
        registeredAt: daysAgo(260),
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
        department: "B.Tech",
        registeredAt: daysAgo(300),
      },
      {
        id: "SIM-0347",
        type: AssetType.SIM,
        status: AssetStatus.AVAILABLE,
        number: "8884792160",
        iccid: "89911012000032000347",
        operator: "Airtel",
        plan: "Unlimited 249",
        charge: 249,
        department: "BBA",
        registeredAt: daysAgo(320),
      },
      {
        id: "SIM-0042",
        type: AssetType.SIM,
        status: AssetStatus.AVAILABLE,
        number: "9845018142",
        iccid: "89911012000032000042",
        operator: "Jio",
        plan: "Campus 399",
        charge: 399,
        registeredAt: daysAgo(30),
      },
      {
        id: "SIM-0038",
        type: AssetType.SIM,
        status: AssetStatus.AVAILABLE,
        number: "9900814901",
        iccid: "89911012000032000038",
        operator: "Airtel",
        plan: "Education 299",
        charge: 299,
        registeredAt: daysAgo(28),
      },
      {
        id: "SIM-0035",
        type: AssetType.SIM,
        status: AssetStatus.AVAILABLE,
        number: "7019254211",
        iccid: "89911012000032000035",
        operator: "Vi",
        plan: "Unlimited 349",
        charge: 349,
        registeredAt: daysAgo(25),
      },
      {
        id: "SIM-0029",
        type: AssetType.SIM,
        status: AssetStatus.AVAILABLE,
        number: "8073149077",
        iccid: "89911012000032000029",
        operator: "BSNL",
        plan: "Institution 199",
        charge: 199,
        registeredAt: daysAgo(20),
      },
      {
        id: "MOB-0192",
        type: AssetType.MOBILE,
        status: AssetStatus.DAMAGED,
        device: "Samsung Galaxy A55 5G",
        imei: "356938035642841",
        serial: "R58W31ABC2X",
        purchaseDate: "2025-07-04",
        charge: 18900,
        department: "PU",
        holderId: "P4",
        registeredAt: daysAgo(160),
      },
      {
        id: "MOB-0184",
        type: AssetType.MOBILE,
        status: AssetStatus.AVAILABLE,
        device: "Motorola Edge 50 Fusion",
        imei: "862349045671078",
        purchaseDate: "2026-03-12",
        charge: 22999,
        registeredAt: daysAgo(60),
      },
      {
        id: "MOB-0177",
        type: AssetType.MOBILE,
        status: AssetStatus.AVAILABLE,
        device: "Nothing Phone (2a)",
        imei: "359201067893462",
        purchaseDate: "2026-04-02",
        charge: 23999,
        registeredAt: daysAgo(50),
      },
    ];

    for (const asset of assets) {
      await tx.asset.upsert({
        where: { id: asset.id },
        update: {},
        create: {
          id: asset.id,
          type: asset.type,
          status: asset.status,
          number: asset.number ?? null,
          iccid: asset.iccid ?? null,
          operator: asset.operator ?? null,
          plan: asset.plan ?? null,
          charge: asset.charge,
          device: asset.device ?? null,
          imei: asset.imei ?? null,
          serial: asset.serial ?? null,
          purchaseDate: asset.purchaseDate ?? null,
          registeredAt: asset.registeredAt,
          department: asset.department ?? null,
          departmentId: asset.department ? (deptByName.get(asset.department) ?? null) : null,
          holderId: asset.holderId ?? null,
          issuedAt: asset.issuedAt ?? null,
          dueDate: asset.dueDate ?? null,
        },
      });
    }

    const assignmentSeeds = [
      {
        id: "seed-assign-sim-0419",
        assetId: "SIM-0419",
        employeeId: "P1",
        issuedAt: daysAgo(40),
        dueDate: daysFromNow(20),
      },
      {
        id: "seed-assign-sim-0398",
        assetId: "SIM-0398",
        employeeId: "P2",
        issuedAt: daysAgo(60),
        dueDate: daysAgo(4),
      },
      {
        id: "seed-assign-sim-0381",
        assetId: "SIM-0381",
        employeeId: "P3",
        issuedAt: daysAgo(200),
        dueDate: null,
      },
      {
        id: "seed-assign-mob-0192",
        assetId: "MOB-0192",
        employeeId: "P4",
        issuedAt: daysAgo(150),
        dueDate: null,
        damagedAt: daysAgo(10),
      },
    ];

    for (const assign of assignmentSeeds) {
      await tx.assignment.upsert({
        where: { id: assign.id },
        update: {},
        create: assign,
      });
    }

    await tx.$executeRaw`
      INSERT INTO "IdSequence" ("prefix", "lastVal", "updatedAt")
      VALUES ('SIM', 421, NOW()), ('MOB', 192, NOW())
      ON CONFLICT ("prefix") DO UPDATE
        SET "lastVal" = GREATEST("IdSequence"."lastVal", EXCLUDED."lastVal"),
            "updatedAt" = NOW()
    `;

    const logEntries = assets
      .slice()
      .reverse()
      .map((asset, index) => ({
        id: `L${index}`,
        ts: asset.registeredAt,
        action: asset.type === AssetType.SIM ? "SIM created" : "Mobile registered",
        assetId: asset.id,
        assetRef: asset.id,
        details:
          asset.type === AssetType.SIM ? `${asset.operator} ${asset.plan}` : (asset.device ?? ""),
        actor: "Admin office",
      }));

    await tx.activityLog.createMany({
      data: logEntries,
      skipDuplicates: true,
    });
  });
}
