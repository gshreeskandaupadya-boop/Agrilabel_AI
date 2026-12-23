/**
 * Deployment E2E test
 * 
 * Tests the full API flow against a MongoDB instance.
 * 
 * Usage with in-memory MongoDB (requires internet to download binary):
 *   MONGO_MEM=1 npx tsx tests/deploy-e2e.ts
 * 
 * Usage with MongoDB Atlas:
 *   MONGODB_URI="mongodb+srv://..." JWT_SECRET="..." npx tsx tests/deploy-e2e.ts
 */

async function main() {
  let mongod: any = null;

  // Set up MongoDB
  if (process.env.MONGO_MEM === '1') {
    console.log('Starting MongoDB in-memory server...');
    const { MongoMemoryServer } = await import('mongodb-memory-server');
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri();
    console.log(`✓ MongoDB in-memory running at ${process.env.MONGODB_URI}`);
  } else if (!process.env.MONGODB_URI) {
    console.error('Error: Set MONGODB_URI or MONGO_MEM=1');
    process.exit(1);
  }

  // Set required env vars
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-key-for-deployment-verification';
  process.env.JWT_EXPIRES = '1h';
  process.env.AI_PROVIDER = process.env.AI_PROVIDER || 'none';

  // Dynamically import server modules
  const { getDb, closeDb } = await import('../server/db.js');
  const { createAdminUser, authenticateAdmin, verifyToken, signToken } = await import('../server/auth.js');
  const { createProfile, verifyProfilePin, listProfiles, deleteProfile, updateProfileLanguage } = await import('../server/profileStore.js');
  const { insertScanSummary, searchScanHistory, loadScanById, deleteScan, deleteAllHistory, syncPush, syncPull, appendHistoryQa, clearHistoryQa } = await import('../server/historyStore.js');
  const { uploadPhoto, downloadPhoto, listPhotosForScan, deletePhotosForScan } = await import('../server/photoStore.js');

  try {
    // 1. Connect to DB
    console.log('\n--- Test 1: MongoDB connection ---');
    const db = await getDb();
    console.log('✓ Connected to MongoDB');

    // 2. Create admin
    console.log('\n--- Test 2: Create admin ---');
    const admin = await createAdminUser('testadmin', 'testpassword123');
    console.log(`✓ Admin created: ${admin.username} (${admin.role})`);

    // Test duplicate
    try {
      await createAdminUser('testadmin', 'other');
      throw new Error('Should have rejected duplicate admin');
    } catch (e: any) {
      if (e.message.includes('already exists')) {
        console.log('✓ Duplicate admin rejected');
      } else {
        throw e;
      }
    }

    // 3. Authenticate
    console.log('\n--- Test 3: Admin login ---');
    const authResult = await authenticateAdmin('testadmin', 'testpassword123');
    if (!authResult) throw new Error('Auth failed');
    console.log(`✓ Login successful, token received`);

    // Verify token
    const payload = verifyToken(authResult.token);
    if (!payload || payload.role !== 'admin') throw new Error('Bad token payload');
    console.log('✓ Token verified, role = admin');

    // Sign new token and verify
    const newToken = signToken({ sub: 'test-sub', role: 'admin' });
    const newPayload = verifyToken(newToken);
    if (!newPayload || newPayload.sub !== 'test-sub') throw new Error('New token verification failed');
    console.log('✓ Token sign/verify round-trip works');

    // Bad credentials
    const badAuth = await authenticateAdmin('testadmin', 'wrongpassword');
    if (badAuth !== null) throw new Error('Should have rejected bad password');
    console.log('✓ Bad password rejected');

    // 4. Create profile
    console.log('\n--- Test 4: Profile CRUD ---');
    const createResult = await createProfile({ name: 'Ramesh', pin: '1234', language: 'en' });
    if (!createResult.ok) throw new Error(`Profile creation failed: ${createResult.error}`);
    const profile = createResult.profile;
    console.log(`✓ Profile created: ${profile.name} (${profile.profile_id})`);

    // List profiles
    const profiles = await listProfiles();
    if (profiles.length !== 1) throw new Error(`Expected 1 profile, got ${profiles.length}`);
    console.log('✓ List profiles returned 1');

    // Verify PIN
    const verifyResult = await verifyProfilePin(profile.profile_id, '1234');
    if (!verifyResult.ok) throw new Error('PIN verification failed');
    console.log('✓ PIN verified successfully');

    // Wrong PIN
    const wrongResult = await verifyProfilePin(profile.profile_id, '9999');
    if (wrongResult.ok) throw new Error('Should have rejected wrong PIN');
    console.log(`✓ Wrong PIN rejected (${wrongResult.message})`);

    // Update language
    const updated = await updateProfileLanguage(profile.profile_id, 'hi');
    if (!updated || updated.language !== 'hi') throw new Error('Language update failed');
    console.log('✓ Language updated to Hindi');

    // 5. History / scan storage
    console.log('\n--- Test 5: History & scan storage ---');
    const mockScan = {
      schema_version: '1.0.0',
      scan_id: 'test-scan-001',
      product_category: 'pesticide' as const,
      language: 'en',
      safety_banner: 'Follow the label.',
      read_ok_disclaimer: 'Matches scanned text.',
      source_images: [],
      fields: {
        product_name: {
          field_name: 'product_name',
          value: 'Test Pesticide',
          status: 'READ_OK' as const,
          source_quotation: 'Test Pesticide',
          source_image_id: null,
          source_page: null,
          bounding_boxes: [],
          ocr_word_ids: [],
          ocr_confidence: 0.95,
          validation_notes: [],
          candidate_values: [],
          recommended_action: '',
        },
      },
      raw_ocr_text: 'Test Pesticide',
      warnings: [],
      conflicts_detected: 0,
      created_at: new Date().toISOString(),
    };

    const entry = await insertScanSummary(mockScan, {}, profile.profile_id);
    console.log(`✓ Scan inserted: ${entry.scan_id}`);

    // Search history
    const entries = await searchScanHistory({ profileId: profile.profile_id });
    if (entries.length !== 1) throw new Error(`Expected 1 entry, got ${entries.length}`);
    console.log('✓ History search returned 1 entry');

    // Search by query
    const filtered = await searchScanHistory({ profileId: profile.profile_id, query: 'Test' });
    if (filtered.length !== 1) throw new Error(`Expected 1 filtered entry, got ${filtered.length}`);
    console.log('✓ History search by query works');

    // Load by ID
    const loaded = await loadScanById('test-scan-001', profile.profile_id);
    if (!loaded || loaded.scan_id !== 'test-scan-001') throw new Error('Load by ID failed');
    console.log('✓ Scan loaded by ID');

    // Append QA
    const mockQa = {
      question: 'What is the dose?',
      answer: 'Follow the label.',
      matched_field: null,
      status: null,
      source_quotation: null,
      source_image_id: null,
      source_page: null,
      bounding_boxes: [],
      refused: true,
      warnings: [],
      safety_banner: 'Follow the label.',
    };
    await appendHistoryQa('test-scan-001', mockQa, profile.profile_id);
    console.log('✓ QA appended to history');

    // Clear QA
    await clearHistoryQa('test-scan-001', profile.profile_id);
    console.log('✓ QA cleared from history');

    // 6. GridFS photo storage
    console.log('\n--- Test 6: GridFS photo storage ---');
    const testBuffer = Buffer.from('fake-jpeg-data-for-testing-purposes');
    const stored = await uploadPhoto({
      buffer: testBuffer,
      filename: 'test-photo.jpg',
      contentType: 'image/jpeg',
      scanId: 'test-scan-001',
      side: 'front',
      page: 1,
    });
    console.log(`✓ Photo uploaded to GridFS: ${stored.fileId}`);

    // List photos
    const photos = await listPhotosForScan('test-scan-001');
    if (photos.length !== 1) throw new Error(`Expected 1 photo, got ${photos.length}`);
    console.log('✓ Photo listing returned 1');

    // Download photo
    const downloaded = await downloadPhoto(stored.fileId);
    if (!downloaded) throw new Error('Photo download failed');
    if (!downloaded.buffer.equals(testBuffer)) throw new Error('Downloaded buffer mismatch');
    console.log('✓ Photo downloaded and verified');

    // Download non-existent photo
    const missing = await downloadPhoto('000000000000000000000000');
    if (missing !== null) throw new Error('Should return null for missing photo');
    console.log('✓ Missing photo returns null');

    // 7. Offline sync
    console.log('\n--- Test 7: Offline sync ---');
    const syncScan = {
      ...mockScan,
      scan_id: 'test-scan-sync-001',
      created_at: new Date().toISOString(),
    };
    const syncResult = await syncPush({
      profile_id: profile.profile_id,
      scans: [{ scan: syncScan, thumbnails: {} }],
    });
    if (syncResult.inserted !== 1) throw new Error(`Sync push expected 1 inserted, got ${syncResult.inserted}`);
    console.log(`✓ Sync push: ${syncResult.inserted} inserted, ${syncResult.updated} updated`);

    // Pull
    const pulled = await syncPull(profile.profile_id);
    if (pulled.length < 2) throw new Error(`Expected at least 2 records from pull, got ${pulled.length}`);
    console.log(`✓ Sync pull returned ${pulled.length} records`);

    // Pull with since filter
    const futureDate = new Date(Date.now() + 86400000).toISOString();
    const pulledSince = await syncPull(profile.profile_id, futureDate);
    if (pulledSince.length !== 0) throw new Error(`Expected 0 records since future date, got ${pulledSince.length}`);
    console.log('✓ Sync pull with since filter works');

    // 8. Delete scan
    console.log('\n--- Test 8: Delete operations ---');
    const deleted = await deleteScan('test-scan-001', profile.profile_id);
    if (deleted !== 1) throw new Error(`Expected 1 deleted, got ${deleted}`);
    console.log('✓ Scan deleted');

    // Delete photos
    const deletedPhotos = await deletePhotosForScan('test-scan-001');
    console.log(`✓ Deleted ${deletedPhotos} photos from GridFS`);

    // Delete all history
    const allDeleted = await deleteAllHistory(profile.profile_id);
    console.log(`✓ Deleted ${allDeleted} remaining history entries`);

    // Delete profile
    const profileDeleted = await deleteProfile(profile.profile_id);
    if (!profileDeleted) throw new Error('Profile deletion failed');
    console.log('✓ Profile deleted');

    console.log('\n═══════════════════════════════════════');
    console.log('  ✓ ALL 8 TEST SUITES PASSED');
    console.log('═══════════════════════════════════════');
    console.log('\nDeployment verification complete:');
    console.log('  • MongoDB connection ✓');
    console.log('  • Admin auth (JWT) ✓');
    console.log('  • Profile CRUD ✓');
    console.log('  • Scan history (MongoDB) ✓');
    console.log('  • Photo storage (GridFS) ✓');
    console.log('  • Offline sync (push/pull) ✓');
    console.log('  • Cleanup/delete ✓');

  } catch (err) {
    console.error('\n✗ TEST FAILED:', err);
    process.exitCode = 1;
  } finally {
    await closeDb();
    if (mongod) {
      await mongod.stop();
      console.log('\nMongoDB stopped.');
    }
  }
}

main();
