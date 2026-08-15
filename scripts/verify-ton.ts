/**
 * TON minting smoke test
 * Run: npx tsx scripts/verify-ton.ts
 *
 * Checks:
 *  1. TON_MINTER_MNEMONIC and TON_COLLECTION_ADDRESS are set
 *  2. TON endpoint is reachable
 *  3. Wallet address can be derived from mnemonic (no network needed)
 *  4. Collection contract responds to get_collection_data (reads next_item_index)
 *  5. get_nft_address_by_index returns a valid address for index 0
 *  6. Minter wallet balance is checked (warn if < 0.1 TON)
 *
 * Does NOT send any transactions.
 */
import { TonClient, WalletContractV4, Address } from '@ton/ton';
import { mnemonicToPrivateKey } from '@ton/crypto';
import { config } from '../src/config/index';
import { fromNano } from '@ton/ton';

async function main() {
  console.log('=== TON smoke test ===\n');
  console.log(`   Network: ${config.ton.network}`);
  console.log(`   Endpoint: ${config.ton.endpoint}`);

  // 1. Credential presence
  if (!config.ton.minterMnemonic) {
    console.error('❌ TON_MINTER_MNEMONIC is not set');
    process.exit(1);
  }
  if (!config.ton.collectionAddress) {
    console.error('❌ TON_COLLECTION_ADDRESS is not set');
    process.exit(1);
  }
  console.log('✅ TON_MINTER_MNEMONIC present');
  console.log(`✅ TON_COLLECTION_ADDRESS: ${config.ton.collectionAddress}`);

  // 2. Derive wallet address from mnemonic (pure crypto — no network)
  console.log('\n--- Wallet derivation ---');
  const mnemonic = config.ton.minterMnemonic.trim().split(/\s+/);
  if (mnemonic.length !== 24) {
    console.error(`❌ Mnemonic should have 24 words, got ${mnemonic.length}`);
    process.exit(1);
  }
  const keyPair = await mnemonicToPrivateKey(mnemonic);
  const wallet = WalletContractV4.create({ publicKey: keyPair.publicKey, workchain: 0 });
  const walletAddress = wallet.address.toString({ bounceable: false });
  console.log(`✅ Minter wallet address derived: ${walletAddress}`);

  // 3. Endpoint reachability
  console.log('\n--- Endpoint reachability ---');
  const tc = new TonClient({
    endpoint: config.ton.endpoint,
    apiKey: config.ton.apiKey || undefined,
  });

  let collectionAddress: Address;
  try {
    collectionAddress = Address.parse(config.ton.collectionAddress);
  } catch {
    console.error('❌ TON_COLLECTION_ADDRESS is not a valid TON address');
    process.exit(1);
  }

  // 4. Collection contract — get_collection_data
  console.log('\n--- Collection contract ---');
  let nextItemIndex: bigint;
  try {
    const { stack } = await tc.runMethod(collectionAddress, 'get_collection_data');
    nextItemIndex = stack.readBigNumber();
    console.log(`✅ get_collection_data OK — next_item_index: ${nextItemIndex}`);
  } catch (err: any) {
    console.error(`❌ get_collection_data failed: ${err.message}`);
    console.error('   Check TON_ENDPOINT, TON_API_KEY, and that the collection contract is deployed');
    process.exit(1);
  }

  // 5. NFT address derivation
  console.log('\n--- NFT address derivation ---');
  try {
    const { stack: s2 } = await tc.runMethod(collectionAddress, 'get_nft_address_by_index', [
      { type: 'int', value: 0n },
    ]);
    const nftAddr = s2.readAddress().toString();
    console.log(`✅ get_nft_address_by_index(0) = ${nftAddr}`);
  } catch (err: any) {
    console.error(`❌ get_nft_address_by_index failed: ${err.message}`);
    process.exit(1);
  }

  // 6. Minter wallet balance
  console.log('\n--- Minter wallet balance ---');
  try {
    const balance = await tc.getBalance(wallet.address);
    const balanceTon = parseFloat(fromNano(balance));
    if (balanceTon < 0.1) {
      console.warn(`⚠️  Minter wallet balance is LOW: ${balanceTon.toFixed(4)} TON`);
      console.warn('   Top up the wallet before minting NFTs');
    } else {
      console.log(`✅ Minter balance: ${balanceTon.toFixed(4)} TON`);
    }
  } catch (err: any) {
    console.warn(`⚠️  Could not check wallet balance: ${err.message}`);
  }

  console.log('\n✅ TON configuration is ready for minting.');
  console.log('   The actual mint (sendExternalMessage) is not sent during this smoke test.');
}

main().catch((err) => {
  console.error('Unexpected error:', err.message);
  process.exit(1);
});
