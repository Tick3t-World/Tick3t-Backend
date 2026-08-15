import { TonClient, WalletContractV4, internal, toNano, Address, beginCell, Cell } from '@ton/ton';
import { mnemonicToPrivateKey } from '@ton/crypto';
import { config } from '../config';

let client: TonClient | null = null;

function getClient(): TonClient {
  if (!client) {
    client = new TonClient({
      endpoint: config.ton.endpoint,
      apiKey: config.ton.apiKey || undefined,
    });
  }
  return client;
}

// ─── TEP-62 NFT Item content encoding ────────────────────────────────────────

function buildNftItemContent(metadataUri: string): Cell {
  return beginCell()
    .storeUint(1, 8)          // off-chain content prefix
    .storeStringTail(metadataUri)
    .endCell();
}

// ─── Derive NFT item address from collection ──────────────────────────────────
// TEP-62 collections expose get_nft_address_by_index(item_index) — a pure
// computation that returns the deterministic item contract address even before
// the NFT is deployed. This is the canonical approach for address derivation.

async function getNftAddressByIndex(collectionAddress: Address, itemIndex: bigint): Promise<string> {
  const tc = getClient();
  const { stack } = await tc.runMethod(collectionAddress, 'get_nft_address_by_index', [
    { type: 'int', value: itemIndex },
  ]);
  return stack.readAddress().toString();
}

// ─── Get collection's next item index ────────────────────────────────────────
// TEP-62 get_collection_data() returns (next_item_index, collection_content, owner_address).
// This is the collection-owned monotone counter, NOT the minter wallet seqno.

async function getNextItemIndex(collectionAddress: Address): Promise<bigint> {
  const tc = getClient();
  const { stack } = await tc.runMethod(collectionAddress, 'get_collection_data');
  return stack.readBigNumber(); // first return value is next_item_index
}

// ─── Mint a single NFT ticket ─────────────────────────────────────────────────
// Sends a TEP-62 deploy_nft_item message to the collection contract.
// Uses the collection's own next_item_index (not the wallet seqno) so the
// derived NFT address is always correct regardless of wallet transaction history.
// Never persists fabricated addresses — throws on misconfiguration.

export async function mintTicketNft(opts: {
  ticketId: string;
  ownerWalletAddress: string;
  metadataUri: string;
}): Promise<{ nftAddress: string; txHash: string }> {
  if (!config.ton.minterMnemonic || !config.ton.collectionAddress) {
    throw new Error('TON minter not configured — set TON_MINTER_MNEMONIC and TON_COLLECTION_ADDRESS');
  }

  const tc = getClient();
  const mnemonic = config.ton.minterMnemonic.split(' ');
  const keyPair = await mnemonicToPrivateKey(mnemonic);
  const wallet = WalletContractV4.create({ publicKey: keyPair.publicKey, workchain: 0 });
  const walletContract = tc.open(wallet);

  const collectionAddress = Address.parse(config.ton.collectionAddress);
  const ownerAddress = Address.parse(opts.ownerWalletAddress);

  // Read the collection's item counter and wallet seqno in parallel
  const [nextItemIndex, seqno] = await Promise.all([
    getNextItemIndex(collectionAddress),
    walletContract.getSeqno(),
  ]);

  // TEP-62 mint message body — item_index is the collection's own counter
  const mintBody = beginCell()
    .storeUint(1, 32)               // op: deploy_nft_item
    .storeUint(0, 64)               // query_id
    .storeUint(nextItemIndex, 64)   // item_index from collection (not wallet seqno)
    .storeCoins(toNano('0.05'))      // amount forwarded to the new item contract
    .storeRef(
      beginCell()
        .storeAddress(ownerAddress)
        .storeRef(buildNftItemContent(opts.metadataUri))
        .endCell()
    )
    .endCell();

  // Build the signed transfer cell so we can capture its hash before sending
  const transferCell = walletContract.createTransfer({
    secretKey: keyPair.secretKey,
    seqno,
    messages: [
      internal({
        to: collectionAddress,
        value: toNano('0.07'),
        body: mintBody,
        bounce: true,
      }),
    ],
  });

  // External message hash — stable reference to this send; derivable from the cell
  const externalMsgHash = transferCell.hash().toString('hex');

  // Broadcast the signed message
  await tc.sendExternalMessage(wallet, transferCell);

  // Derive the NFT item address deterministically from the collection contract.
  // get_nft_address_by_index is a pure function — available immediately post-send.
  const nftAddress = await getNftAddressByIndex(collectionAddress, nextItemIndex);

  return { nftAddress, txHash: externalMsgHash };
}

// ─── Verify NFT ownership ────────────────────────────────────────────────────

export async function verifyNftOwnership(opts: {
  nftAddress: string;
  expectedOwner: string;
}): Promise<{ isOwner: boolean; currentOwner: string | null }> {
  try {
    const tc = getClient();
    const nftAddress = Address.parse(opts.nftAddress);
    const { stack } = await tc.runMethod(nftAddress, 'get_nft_data');

    // TEP-62: get_nft_data returns (init?, index, collection_addr, owner_addr, content)
    stack.skip(2); // skip init flag and index
    stack.readAddress(); // collection address
    const ownerAddress = stack.readAddress();
    const currentOwner = ownerAddress.toString();
    const isOwner = currentOwner === Address.parse(opts.expectedOwner).toString();

    return { isOwner, currentOwner };
  } catch {
    return { isOwner: false, currentOwner: null };
  }
}

// ─── Get TON wallet balance ───────────────────────────────────────────────────

export async function getWalletBalance(address: string): Promise<string> {
  const tc = getClient();
  const balance = await tc.getBalance(Address.parse(address));
  return balance.toString();
}

// ─── TON payout: build phase (returns hash + cell without broadcasting) ───────
// Callers must save the txHash durably BEFORE calling broadcastTonPayout,
// so that if the broadcast succeeds but the subsequent DB write fails, the hash
// is preserved for on-chain reconciliation.

export async function prepareTonPayout(opts: {
  toAddress: string;
  nanotons: bigint; // 1 TON = 1_000_000_000 nanotons
  memo?: string;
}): Promise<{ txHash: string; _cell: Cell; _wallet: WalletContractV4 }> {
  if (!config.ton.minterMnemonic) {
    throw new Error('TON minter not configured — set TON_MINTER_MNEMONIC');
  }

  const tc = getClient();
  const mnemonic = config.ton.minterMnemonic.trim().split(/\s+/);
  const keyPair = await mnemonicToPrivateKey(mnemonic);
  const wallet = WalletContractV4.create({ publicKey: keyPair.publicKey, workchain: 0 });
  const walletContract = tc.open(wallet);

  const toAddress = Address.parse(opts.toAddress);
  const seqno = await walletContract.getSeqno();

  const body = opts.memo
    ? beginCell().storeUint(0, 32).storeStringTail(opts.memo).endCell()
    : undefined;

  const transferCell = walletContract.createTransfer({
    secretKey: keyPair.secretKey,
    seqno,
    messages: [
      internal({
        to: toAddress,
        value: opts.nanotons,
        body,
        bounce: false, // non-bounceable for user wallets
      }),
    ],
  });

  return { txHash: transferCell.hash().toString('hex'), _cell: transferCell, _wallet: wallet };
}

// ─── TON payout: broadcast phase ─────────────────────────────────────────────
// Call only after saving txHash to the payout record.
// The cell was signed at prepare-time and is ready to submit.

export async function broadcastTonPayout(cell: Cell, wallet: WalletContractV4): Promise<void> {
  const tc = getClient();
  await tc.sendExternalMessage(wallet, cell);
}

// ─── Convenience wrapper (prepare + broadcast in one call) ───────────────────
// Use only when you don't need durable pre-save semantics.

export async function sendTonPayout(opts: {
  toAddress: string;
  nanotons: bigint;
  memo?: string;
}): Promise<{ txHash: string }> {
  const { txHash, _cell, _wallet } = await prepareTonPayout(opts);
  await broadcastTonPayout(_cell, _wallet);
  return { txHash };
}
