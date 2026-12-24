import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { customAlphabet } from 'nanoid';

const prisma = new PrismaClient();
const genCode = customAlphabet('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 6);

async function main() {
  if (!['development', 'test'].includes(process.env.NODE_ENV ?? '')) {
    throw new Error('Sample data may only be loaded with NODE_ENV=development or NODE_ENV=test.');
  }
  console.log('🌱 Seeding database...');

  // ─── Admin user ────────────────────────────────────────────────────────────
  const adminPassword = await bcrypt.hash('Admin@123456', 12);
  const admin = await prisma.user.upsert({
    where: { email: 'admin@tick3t.co' },
    update: {},
    create: {
      email: 'admin@tick3t.co',
      passwordHash: adminPassword,
      emailVerifiedAt: new Date(),
      profile: { create: { displayName: 'Tick3t Admin' } },
      role: { create: { role: 'admin' } },
    },
  });
  console.log('✅ Admin user:', admin.email);

  // ─── Demo organizer ────────────────────────────────────────────────────────
  const orgPassword = await bcrypt.hash('Organizer@123456', 12);
  const organizer = await prisma.user.upsert({
    where: { email: 'organizer@demo.com' },
    update: {},
    create: {
      email: 'organizer@demo.com',
      passwordHash: orgPassword,
      emailVerifiedAt: new Date(),
      profile: { create: { displayName: 'Demo Organizer' } },
      role: { create: { role: 'organizer' } },
      organizerProfile: {
        create: {
          businessName: 'Demo Events Co.',
          contactEmail: 'organizer@demo.com',
          verificationStatus: 'verified',
          verifiedAt: new Date(),
        },
      },
    },
  });
  console.log('✅ Demo organizer:', organizer.email);

  // ─── Demo user ─────────────────────────────────────────────────────────────
  const userPassword = await bcrypt.hash('User@123456', 12);
  const demoUser = await prisma.user.upsert({
    where: { email: 'user@demo.com' },
    update: {},
    create: {
      email: 'user@demo.com',
      passwordHash: userPassword,
      emailVerifiedAt: new Date(),
      profile: { create: { displayName: 'Demo Fan' } },
      role: { create: { role: 'user' } },
    },
  });
  console.log('✅ Demo user:', demoUser.email);

  // ─── Demo events ───────────────────────────────────────────────────────────
  const organizerProfile = await prisma.organizerProfile.findUnique({ where: { id: organizer.id } });

  const harareJazz = await prisma.event.upsert({
    where: { eventCode: 'JAZZ01' },
    update: {},
    create: {
      organizerId: organizer.id,
      title: 'Harare Jazz Night',
      description: 'An unforgettable evening of jazz under the stars at the Harare Gardens.',
      category: 'music',
      venueName: 'Harare Gardens',
      venueAddress: '67 Borrowdale Rd, Harare',
      locationCity: 'Harare',
      locationCountry: 'Zimbabwe',
      startsAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      endsAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000 + 4 * 60 * 60 * 1000),
      totalCapacity: 500,
      eventCode: 'JAZZ01',
      status: 'published',
      settings: { allowOfflineMode: true, requireDoubleVerification: false, autoFlagSuspicious: true },
      ticketTiers: {
        create: [
          { name: 'General Admission', tierType: 'general', price: 15.00, currency: 'USD', totalSupply: 400, remainingSupply: 400 },
          { name: 'VIP', tierType: 'vip', price: 40.00, currency: 'USD', totalSupply: 100, remainingSupply: 100 },
        ],
      },
    },
  });
  console.log('✅ Demo event:', harareJazz.title, '(code:', harareJazz.eventCode + ')');

  const techConf = await prisma.event.upsert({
    where: { eventCode: 'TECH01' },
    update: {},
    create: {
      organizerId: organizer.id,
      title: 'Zimbabwe Tech Summit 2026',
      description: 'The biggest tech conference in Zimbabwe. Speakers from Google, Microsoft, and leading African startups.',
      category: 'tech',
      venueName: 'Harare International Conference Centre',
      venueAddress: 'Corner of Samora Machel Ave & Jason Moyo Ave, Harare',
      locationCity: 'Harare',
      locationCountry: 'Zimbabwe',
      startsAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      totalCapacity: 1000,
      eventCode: 'TECH01',
      status: 'published',
      settings: { allowOfflineMode: true, requireDoubleVerification: true, autoFlagSuspicious: true },
      ticketTiers: {
        create: [
          { name: 'Early Bird', tierType: 'early_bird', price: 25.00, currency: 'USD', totalSupply: 200, remainingSupply: 200, saleEndsAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000) },
          { name: 'General', tierType: 'general', price: 50.00, currency: 'USD', totalSupply: 700, remainingSupply: 700 },
          { name: 'VIP + Workshop', tierType: 'vip', price: 120.00, currency: 'USD', totalSupply: 100, remainingSupply: 100 },
        ],
      },
    },
  });
  console.log('✅ Demo event:', techConf.title, '(code:', techConf.eventCode + ')');

  // ─── Demo payout record ────────────────────────────────────────────────────
  await prisma.payout.upsert({
    where: { id: 'demo-payout-001' },
    update: {},
    create: {
      id: 'demo-payout-001',
      recipientId: organizer.id,
      recipientType: 'organizer',
      amount: 142.50,
      currency: 'USD',
      method: 'bank_transfer',
      status: 'completed',
      notes: 'Demo payout for Harare Jazz Night ticket sales',
      processedAt: new Date(),
    },
  });
  console.log('✅ Demo payout record created');

  console.log('\n🎉 Seed complete!');
  console.log('\nDemo credentials:');
  console.log('  Admin:     admin@tick3t.co     / Admin@123456');
  console.log('  Organizer: organizer@demo.com  / Organizer@123456');
  console.log('  User:      user@demo.com       / User@123456');
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(async () => { await prisma.$disconnect(); });
