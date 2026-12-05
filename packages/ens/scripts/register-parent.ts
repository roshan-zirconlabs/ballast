/**
 * Register ENS_PARENT_NAME (a second-level .eth name) on Sepolia via the ENSv2 ETHRegistrar, owned by
 * the manager. Testnet only: pays in Sepolia MockUSDC, which has a public mint (FACTS.md §4).
 * Flow (https://docs.ens.domains/ensv2/eth-registrar): commit → wait MIN_COMMITMENT_AGE → register.
 *
 *   pnpm --filter @ballast/ens run register-parent [-- --dry-run]
 */
import { encodeFunctionData, formatUnits, parseAbi, toHex, zeroAddress, type Address } from 'viem';
import { readContract, sendTransaction, waitForTransactionReceipt } from 'viem/actions';
import { links, main, setup } from './common.js';

// Sepolia ENSv2 deployments: https://docs.ens.domains/learn/deployments (checked 2026-12-05)
const REGISTRAR = (process.env.ENS_V2_ETH_REGISTRAR?.trim() || '0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3') as Address;
const MOCK_USDC = (process.env.ENS_V2_PAYMENT_TOKEN?.trim() || '0x240b0316df57887dbbe58b586508b19e633a14aa') as Address;
const ONE_YEAR = 365n * 24n * 3600n;

const registrarAbi = parseAbi([
  'function isAvailable(string label) view returns (bool)',
  'function getRegisterPrice(string label, uint64 duration, address paymentToken) view returns (uint256 base, uint256 premium)',
  'function MIN_COMMITMENT_AGE() view returns (uint64)',
  'function makeCommitment(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, bytes32 referrer) pure returns (bytes32)',
  'function commit(bytes32 commitment)',
  'function register(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, address paymentToken, bytes32 referrer) returns (uint256)',
]);
const erc20Abi = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
  'function mint(address to, uint256 amount)',
]);
const ZERO32 = `0x${'00'.repeat(32)}` as const;

main(async () => {
  const dryRun = process.argv.includes('--dry-run');
  const { registry, client, wallet } = setup({ needManager: true });
  if (!wallet) throw new Error('missing env: ENS_MANAGER_PRIVATE_KEY');
  const owner = wallet.account.address;
  const [label, tld, ...rest] = registry.parentName.split('.');
  if (!label || tld !== 'eth' || rest.length) throw new Error(`ENS_PARENT_NAME must be <label>.eth, got ${registry.parentName}`);

  const send = async (what: string, to: Address, data: `0x${string}`) => {
    const hash = await sendTransaction(wallet, { to, data, account: wallet.account, chain: wallet.chain });
    const r = await waitForTransactionReceipt(client, { hash });
    if (r.status !== 'success') throw new Error(`${what} reverted: ${links.tx(hash)}`);
    console.log(`  ${what}: ${links.tx(hash)}`);
  };

  if (!(await readContract(client, { address: REGISTRAR, abi: registrarAbi, functionName: 'isAvailable', args: [label] }))) {
    console.log(`${registry.parentName} is not available (already registered?). Nothing to do.`);
    return;
  }
  const [base, premium] = await readContract(client, { address: REGISTRAR, abi: registrarAbi, functionName: 'getRegisterPrice', args: [label, ONE_YEAR, MOCK_USDC] });
  const price = base + premium;
  console.log(`${registry.parentName}: available, 1 year = ${formatUnits(price, 6)} MockUSDC, owner ${owner}`);
  if (dryRun) return console.log('dry run: nothing sent');

  const bal = await readContract(client, { address: MOCK_USDC, abi: erc20Abi, functionName: 'balanceOf', args: [owner] });
  if (bal < price) await send('mint MockUSDC (testnet faucet)', MOCK_USDC, encodeFunctionData({ abi: erc20Abi, functionName: 'mint', args: [owner, price - bal] }));
  const allowance = await readContract(client, { address: MOCK_USDC, abi: erc20Abi, functionName: 'allowance', args: [owner, REGISTRAR] });
  if (allowance < price) await send('approve registrar', MOCK_USDC, encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [REGISTRAR, price] }));

  const secret = toHex(crypto.getRandomValues(new Uint8Array(32)));
  // No subregistry yet (the fleet script attaches one) and no parent resolver: agents resolve via their own resolvers.
  const args = [label, owner, secret, zeroAddress, zeroAddress, ONE_YEAR] as const;
  const commitment = await readContract(client, { address: REGISTRAR, abi: registrarAbi, functionName: 'makeCommitment', args: [...args, ZERO32] });
  await send('commit', REGISTRAR, encodeFunctionData({ abi: registrarAbi, functionName: 'commit', args: [commitment] }));
  const minAge = await readContract(client, { address: REGISTRAR, abi: registrarAbi, functionName: 'MIN_COMMITMENT_AGE' });
  const waitSec = Number(minAge) + 15;
  console.log(`  waiting ${waitSec}s (MIN_COMMITMENT_AGE ${minAge}s)…`);
  await new Promise((r) => setTimeout(r, waitSec * 1000));
  await send('register', REGISTRAR, encodeFunctionData({ abi: registrarAbi, functionName: 'register', args: [...args, MOCK_USDC, ZERO32] }));
  console.log(`registered ${registry.parentName}: ${links.ens(registry.parentName)}`);
});
