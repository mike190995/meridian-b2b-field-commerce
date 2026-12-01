import fs from 'node:fs';
import path from 'node:path';

const dbPath = path.resolve('src/data/embedded-db.json');
const db = JSON.parse(fs.readFileSync(dbPath, 'utf8'));

if (!Array.isArray(db.quarantineRecords) || db.quarantineRecords.length === 0) {
  db.quarantineRecords = [
    {
      id: 'QRN-3001',
      sku: 'FAN-12B',
      productName: '12-inch Hurricane High-Velocity Floor Fan',
      productTitle: '12-inch Hurricane High-Velocity Floor Fan',
      quantityUnits: 3,
      damagedUnits: 3,
      remainingUnits: 3,
      unitCostBaseTtd: 145,
      status: 'QUARANTINED',
      supplierName: 'Guangzhou BreezePro Industrial Electric',
      invoiceNumber: 'SUP-INV-7719',
      receivedAt: '2026-11-08T15:20:00Z',
      createdAt: '2026-11-08T15:20:00Z',
      damageNotes: 'Outer carton crushed during Pt. Lisas port unloading; fan guards dented.',
      conditionNotes: 'Outer carton crushed during Pt. Lisas port unloading; fan guards dented.',
      resolutions: []
    }
  ];
}

fs.writeFileSync(dbPath, JSON.stringify(db, null, 2), 'utf8');
console.log('Successfully updated src/data/embedded-db.json quarantine count:', db.quarantineRecords.length);
