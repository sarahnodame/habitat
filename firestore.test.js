const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const { test, before, after, beforeEach } = require("node:test");
const fs = require("node:fs");

let testEnv;
const PROJECT_ID = process.env.GCP_PROJECT || "demo-no-project";
const ALICE_UID = "alice_974";
const BOB_UID = "bob_974";

const [emulatorHost, emulatorPortStr] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8085").split(":");
const emulatorPort = parseInt(emulatorPortStr, 10);

before(async () => {
  const rules = fs.readFileSync("./firestore.rules", "utf8");
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules,
      host: emulatorHost,
      port: emulatorPort,
    },
  });
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

beforeEach(async () => {
  if (testEnv) {
    await testEnv.clearFirestore();
  }
});

function buildSignedVoucherPayload(uid, overrides = {}) {
  const now = new Date(Date.now() - 10000);
  return {
    userId: uid,
    voucherNumber: "BV-974-2026-001",
    templateType: "TERRAIN_STANDARD",
    microRegion: "OUEST",
    commune: "Saint-Paul (97434)",
    propertyTitle: "Parcelle Panorama Lagon",
    cadastralRef: "AD 412",
    surfaceSqm: 780,
    priceEur: 315000,
    visitDate: "2026-12-03",
    visitorName: "Alice Hoarau",
    visitorPhone: "0692123456",
    visitorEmail: "alice@reunion.re",
    agentName: "Jean-Marc Grondin",
    agencyName: "Habitat 974",
    signaturePath: "0.10,0.50;0.30,0.45;0.55,0.60",
    status: "SIGNE",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function buildProspectPayload(uid, overrides = {}) {
  const now = new Date(Date.now() - 10000);
  return {
    userId: uid,
    fullName: "Marc Lauret",
    phone: "0692445566",
    email: "marc.lauret@reunion.re",
    transactionType: "BUY",
    targetCategory: "TERRAINS",
    microRegion: "OUEST",
    preferredCommunes: "Saint-Paul, Saint-Leu",
    minBudgetEur: 180000,
    maxBudgetEur: 430000,
    minSurfaceSqm: 600,
    financingStatus: "ACCORD_BANQUE",
    availabilityStatus: "DISPONIBLE",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function buildVoiceNotePayload(uid, overrides = {}) {
  const now = new Date(Date.now() - 10000);
  return {
    userId: uid,
    dossierType: "VISITE",
    dossierId: "visit_1",
    dossierTitle: "Visite · Parcelle Panorama Lagon",
    commune: "Saint-Paul (97434)",
    title: "Compte-rendu visite terrain",
    transcript: "Le client souhaite vérifier le raccordement eau et électricité en limite.",
    summary: "Terrain validé sous réserve de vérification des réseaux.",
    keyPoints: ["Raccordement eau en limite", "PLU zone Ub"],
    durationSeconds: 38,
    localAudioPath: "",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

test("Unauthenticated user cannot read or write visits", async () => {
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  await assertFails(unauthDb.collection("users").doc(ALICE_UID).collection("visits").get());
  await assertFails(
    unauthDb.collection("users").doc(ALICE_UID).collection("visits").doc("visit_1").set({
      userId: ALICE_UID,
      propertyId: "land_974_ouest_01",
      propertyTitle: "Parcelle Panorama Lagon",
      commune: "Saint-Paul (97434)",
      visitDate: "2026-12-08",
      timeSlot: "09h00",
      visitMode: "SUR_PLACE",
      status: "CONFIRMEE",
      visitorName: "Alice",
      visitorPhone: "0692123456",
      createdAt: new Date(Date.now() - 1000),
      updatedAt: new Date(Date.now() - 1000),
    })
  );
});

test("Owner can create, list, reschedule, and cancel a visit; terminal state blocks further edits", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const created = new Date(Date.now() - 10000);
  const visitsRef = aliceDb.collection("users").doc(ALICE_UID).collection("visits");

  await assertSucceeds(
    visitsRef.doc("visit_1").set({
      userId: ALICE_UID,
      propertyId: "land_974_ouest_01",
      propertyTitle: "Parcelle Panorama Lagon",
      commune: "Saint-Paul (97434)",
      visitDate: "2026-12-08",
      timeSlot: "09h00",
      visitMode: "SUR_PLACE",
      status: "CONFIRMEE",
      visitorName: "Alice Hoarau",
      visitorPhone: "0692123456",
      notes: "Accès chemin privé",
      createdAt: created,
      updatedAt: created,
    })
  );

  await assertSucceeds(visitsRef.get());

  await assertSucceeds(
    visitsRef.doc("visit_1").update({
      visitDate: "2026-12-10",
      timeSlot: "16h30",
      status: "REPORTEE",
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  await assertFails(
    visitsRef.doc("visit_1").update({
      isAdmin: true,
      updatedAt: new Date(Date.now() - 500),
    })
  );
  await assertFails(
    visitsRef.doc("visit_1").update({
      createdAt: new Date(Date.now() - 500),
      updatedAt: new Date(Date.now() - 500),
    })
  );

  await assertSucceeds(
    visitsRef.doc("visit_1").update({
      status: "ANNULEE",
      updatedAt: new Date(Date.now() - 500),
    })
  );

  await assertFails(
    visitsRef.doc("visit_1").update({
      status: "CONFIRMEE",
      updatedAt: new Date(Date.now() - 100),
    })
  );
});

test("Rejects @DocumentId id field and future timestamps on create", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const created = new Date(Date.now() - 5000);
  const visitsRef = aliceDb.collection("users").doc(ALICE_UID).collection("visits");

  await assertFails(
    visitsRef.doc("visit_bad_id").set({
      id: "visit_bad_id",
      userId: ALICE_UID,
      propertyId: "land_974_ouest_01",
      propertyTitle: "Parcelle Panorama Lagon",
      commune: "Saint-Paul (97434)",
      visitDate: "2026-12-08",
      timeSlot: "09h00",
      visitMode: "SUR_PLACE",
      status: "CONFIRMEE",
      visitorName: "Alice Hoarau",
      visitorPhone: "0692123456",
      createdAt: created,
      updatedAt: created,
    })
  );

  await assertFails(
    visitsRef.doc("visit_future").set({
      userId: ALICE_UID,
      propertyId: "land_974_ouest_01",
      propertyTitle: "Parcelle Panorama Lagon",
      commune: "Saint-Paul (97434)",
      visitDate: "2026-12-08",
      timeSlot: "09h00",
      visitMode: "SUR_PLACE",
      status: "CONFIRMEE",
      visitorName: "Alice Hoarau",
      visitorPhone: "0692123456",
      createdAt: new Date(Date.now() + 60000),
      updatedAt: new Date(Date.now() + 60000),
    })
  );
});

test("Cross-user read and write are denied", async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await context.firestore().collection("users").doc(BOB_UID).collection("visits").doc("bob_visit").set({
      userId: BOB_UID,
      propertyId: "land_974_sud_04",
      propertyTitle: "Terrain Plat Terre-Sainte",
      commune: "Saint-Pierre (97410)",
      visitDate: "2026-12-09",
      timeSlot: "11h00",
      visitMode: "VISIO_DRONE",
      status: "CONFIRMEE",
      visitorName: "Bob Payet",
      visitorPhone: "0693001122",
      createdAt: new Date(Date.now() - 10000),
      updatedAt: new Date(Date.now() - 10000),
    });
  });

  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  await assertFails(aliceDb.collection("users").doc(BOB_UID).collection("visits").get());
  await assertFails(aliceDb.collection("users").doc(BOB_UID).collection("visits").doc("bob_visit").get());
  await assertFails(
    aliceDb.collection("users").doc(BOB_UID).collection("visits").doc("bob_visit").update({
      status: "ANNULEE",
      updatedAt: new Date(Date.now() - 1000),
    })
  );
});

test("Unauthenticated user cannot read or write signed vouchers", async () => {
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  const ref = unauthDb.collection("users").doc(ALICE_UID).collection("signed_vouchers");
  await assertFails(ref.get());
  await assertFails(ref.doc("voucher_1").set(buildSignedVoucherPayload(ALICE_UID)));
});

test("Owner can create, list, archive, and cancel signed vouchers; terminal state and immutability enforced", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const ref = aliceDb.collection("users").doc(ALICE_UID).collection("signed_vouchers");

  await assertSucceeds(
    ref.doc("voucher_1").set(
      buildSignedVoucherPayload(ALICE_UID, {
        notes: "Client très intéressé par le bornage",
      })
    )
  );

  await assertSucceeds(ref.get());

  // Archive voucher
  await assertSucceeds(
    ref.doc("voucher_1").update({
      status: "ARCHIVE",
      notes: "Dossier transmis au notaire",
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  // Reject ghost field & immutable voucherNumber tampering
  await assertFails(
    ref.doc("voucher_1").update({
      isAdmin: true,
      updatedAt: new Date(Date.now() - 500),
    })
  );
  await assertFails(
    ref.doc("voucher_1").update({
      voucherNumber: "BV-TAMPERED",
      updatedAt: new Date(Date.now() - 500),
    })
  );

  // Reject @DocumentId id field on create
  await assertFails(
    ref.doc("voucher_bad_id").set(
      buildSignedVoucherPayload(ALICE_UID, {
        id: "voucher_bad_id",
      })
    )
  );

  // Cancel voucher (terminal state)
  await assertSucceeds(
    ref.doc("voucher_1").update({
      status: "ANNULE",
      updatedAt: new Date(Date.now() - 200),
    })
  );

  // Terminal state blocks further edits
  await assertFails(
    ref.doc("voucher_1").update({
      status: "SIGNE",
      updatedAt: new Date(Date.now() - 100),
    })
  );
});

test("Cross-user access to signed vouchers is denied", async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await context
      .firestore()
      .collection("users")
      .doc(BOB_UID)
      .collection("signed_vouchers")
      .doc("bob_voucher")
      .set(buildSignedVoucherPayload(BOB_UID));
  });

  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const bobRef = aliceDb.collection("users").doc(BOB_UID).collection("signed_vouchers");
  await assertFails(bobRef.get());
  await assertFails(bobRef.doc("bob_voucher").get());
  await assertFails(
    bobRef.doc("bob_voucher").update({
      status: "ANNULE",
      updatedAt: new Date(Date.now() - 1000),
    })
  );
});

test("Unauthenticated user cannot read or write prospects", async () => {
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  const ref = unauthDb.collection("users").doc(ALICE_UID).collection("prospects");
  await assertFails(ref.get());
  await assertFails(ref.doc("prospect_1").set(buildProspectPayload(ALICE_UID)));
});

test("Owner can create, list, update status, and delete prospects while rejecting invalid payloads", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const ref = aliceDb.collection("users").doc(ALICE_UID).collection("prospects");

  await assertSucceeds(
    ref.doc("prospect_1").set(
      buildProspectPayload(ALICE_UID, {
        notes: "Recherche terrain vue mer ou local commercial",
      })
    )
  );

  await assertSucceeds(
    ref.doc("prospect_maison").set(
      buildProspectPayload(ALICE_UID, {
        targetCategory: "MAISONS",
        notes: "Recherche villa piscine Ouest",
      })
    )
  );

  await assertSucceeds(ref.get());

  await assertSucceeds(
    ref.doc("prospect_1").update({
      availabilityStatus: "VISITE_PLANIFIEE",
      maxBudgetEur: 450000,
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  // Reject invalid budget bounds (max < min)
  await assertFails(
    ref.doc("prospect_1").update({
      minBudgetEur: 500000,
      maxBudgetEur: 300000,
      updatedAt: new Date(Date.now() - 500),
    })
  );

  // Reject ghost field & immutable createdAt tampering
  await assertFails(
    ref.doc("prospect_1").update({
      vipRole: true,
      updatedAt: new Date(Date.now() - 500),
    })
  );
  await assertFails(
    ref.doc("prospect_1").update({
      createdAt: new Date(Date.now() - 500),
      updatedAt: new Date(Date.now() - 500),
    })
  );

  // Reject @DocumentId id field on create
  await assertFails(
    ref.doc("prospect_bad_id").set(
      buildProspectPayload(ALICE_UID, {
        id: "prospect_bad_id",
      })
    )
  );

  await assertSucceeds(ref.doc("prospect_1").delete());
});

test("Cross-user access to prospects is denied", async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await context
      .firestore()
      .collection("users")
      .doc(BOB_UID)
      .collection("prospects")
      .doc("bob_prospect")
      .set(buildProspectPayload(BOB_UID));
  });

  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const bobRef = aliceDb.collection("users").doc(BOB_UID).collection("prospects");
  await assertFails(bobRef.get());
  await assertFails(bobRef.doc("bob_prospect").get());
  await assertFails(
    bobRef.doc("bob_prospect").update({
      availabilityStatus: "ARCHIVE",
      updatedAt: new Date(Date.now() - 1000),
    })
  );
});

test("Unauthenticated user cannot read or write voice_notes", async () => {
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  const ref = unauthDb.collection("users").doc(ALICE_UID).collection("voice_notes");
  await assertFails(ref.get());
  await assertFails(ref.doc("note_1").set(buildVoiceNotePayload(ALICE_UID)));
});

test("Owner can create, read, update, and delete voice_notes while invalid payloads fail", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const ref = aliceDb.collection("users").doc(ALICE_UID).collection("voice_notes");

  await assertSucceeds(ref.doc("note_1").set(buildVoiceNotePayload(ALICE_UID)));
  await assertSucceeds(ref.get());

  await assertSucceeds(
    ref.doc("note_1").update({
      title: "Compte-rendu mis à jour",
      transcript: "Le client confirme son intérêt et demande un bon de visite.",
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  // Reject ghost field & immutable createdAt tampering
  await assertFails(
    ref.doc("note_1").update({
      adminOverride: true,
      updatedAt: new Date(Date.now() - 500),
    })
  );
  await assertFails(
    ref.doc("note_1").update({
      createdAt: new Date(Date.now() - 500),
      updatedAt: new Date(Date.now() - 500),
    })
  );

  // Reject @DocumentId id field on create
  await assertFails(
    ref.doc("note_bad_id").set(
      buildVoiceNotePayload(ALICE_UID, {
        id: "note_bad_id",
      })
    )
  );

  await assertSucceeds(ref.doc("note_1").delete());
});

test("Cross-user access to voice_notes is denied", async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await context
      .firestore()
      .collection("users")
      .doc(BOB_UID)
      .collection("voice_notes")
      .doc("bob_note")
      .set(buildVoiceNotePayload(BOB_UID));
  });

  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const bobRef = aliceDb.collection("users").doc(BOB_UID).collection("voice_notes");
  await assertFails(bobRef.get());
  await assertFails(bobRef.doc("bob_note").get());
  await assertFails(
    bobRef.doc("bob_note").update({
      title: "Pirate",
      updatedAt: new Date(Date.now() - 1000),
    })
  );
});
