// React + TypeScript single-file app
// Filename suggestion: src/App.tsx
// Tailwind CSS is assumed to be available in the project
// Required packages: react, react-dom, ethers
import { useEffect, useState } from 'react';
import { BrowserProvider, sha256, toUtf8Bytes, getBytes, verifyMessage } from 'ethers';

// ---------- Helper: Deterministic stringify ----------
function stableStringify(obj: any): string {
  if (obj === null || typeof obj !== 'object') return JSON.stringify(obj);
  if (Array.isArray(obj)) return '[' + obj.map(stableStringify).join(',') + ']';
  const keys = Object.keys(obj).sort();
  return '{' + keys.map(k => JSON.stringify(k) + ':' + stableStringify(obj[k])).join(',') + '}';
}

function computeHash(data: any): string {
  const json = stableStringify(data);
  return sha256(toUtf8Bytes(json));
}

// ---------- Types ----------
type SignatureBlock = {
  signerId: string;
  signature: string;
  signedAt: string;
  signedHash: string;
};

type DocumentData = {
  payload: any;
  signatures: SignatureBlock[];
};

// ---------- Main Component ----------
export default function App() {
  // Wallet & provider
  const [provider, setProvider] = useState<BrowserProvider | null>(null);
  const [account, setAccount] = useState<string | null>(null);

  // Document state
  const [payload, setPayload] = useState({ documentId: 'CONTRACT-XYZ-123', content: 'This is the legal agreement text...' });
  const [signatures, setSignatures] = useState<SignatureBlock[]>([]);

  // signer order (editable by user)
  const [signerCount, setSignerCount] = useState<number>(3);
  const [signerOrder, setSignerOrder] = useState<string[]>(Array.from({ length: signerCount }));
  const [currentSignerIndex, setCurrentSignerIndex] = useState<number>(0);

  // UI / logs
  const [log, setLog] = useState<string[]>([]);
  const addLog = (l: string) => setLog(prev => [new Date().toLocaleTimeString() + ' — ' + l, ...prev].slice(0, 50));

  // Map signerId -> address (populated when a signer signs with connected wallet; user can edit)
  const [publicKeyMap, setPublicKeyMap] = useState<Record<string, string>>({});

  // Handle signer count changes
  const updateSignerCount = (count: number) => {
    setSignerCount(count);
    const newOrder = Array.from({ length: count }, (_, i) => 
      signerOrder[i] || `signer-${i + 1}`
    );
    setSignerOrder(newOrder);
    setCurrentSignerIndex(0);
    setSignatures([]);
    setPublicKeyMap({});
    addLog(`Updated signer count to ${count}`);
  };

  // Update individual signer name
  const updateSignerName = (index: number, name: string) => {
    const newOrder = [...signerOrder];
    newOrder[index] = name;
    setSignerOrder(newOrder);
  };

  useEffect(() => {
    if ((window as any).ethereum) {
      const p = new BrowserProvider((window as any).ethereum as any);
      setProvider(p);
      
    }
  }, []);

  // Connect wallet
  const connectWallet = async () => {
    if (!(window as any).ethereum) {
      addLog('No Ethereum provider found (install MetaMask).');
      return;
    }
    try {
      await (window as any).ethereum.request({ method: 'eth_requestAccounts' });
      const p = new BrowserProvider((window as any).ethereum as any);
      setProvider(p);
      const signer = await p.getSigner();
      const a = await signer.getAddress();
      setAccount(a);
      addLog('Connected wallet: ' + a);
    } catch (e: any) {
      addLog('User rejected connection or error: ' + e?.message);
    }
  };

  const disconnectWallet = () => {
    setProvider(null);
    setAccount(null);
    addLog('Disconnected wallet (local state only).');
  };

  // Reset document
  const resetDocument = () => {
    setSignatures([]);
    setCurrentSignerIndex(0);
    setPublicKeyMap({});
    addLog('Document reset.');
  };

  // Generate first signature using connected wallet
  const signNextWithWallet = async () => {
    if (!provider || !account) {
      addLog('Connect wallet before signing.');
      return;
    }
    if (currentSignerIndex >= signerOrder.length) {
      addLog('All signers have already signed.');
      return;
    }

    const signerId = signerOrder[currentSignerIndex];

    // compute hash to sign
    const toHash = currentSignerIndex === 0 ? payload : { payload, signature: signatures[currentSignerIndex - 1] };
    const h = computeHash(toHash);

    try {
      const s = await provider.getSigner();
  const signature = await s.signMessage(getBytes(h));
      const block: SignatureBlock = { signerId, signature, signedAt: new Date().toISOString(), signedHash: h };

      // append
      setSignatures(prev => {
        const next = [...prev, block];
        addLog(`Signed as ${signerId} with wallet ${account}`);
        return next;
      });

      // store public key mapping for this signer
      setPublicKeyMap(prev => ({ ...prev, [signerId]: account }));
      setCurrentSignerIndex(i => i + 1);
    } catch (e: any) {
      addLog('Signing failed: ' + e?.message);
    }
  };

  // Allow user to add a signature manually (simulate with raw signature & address)
  const addManualSignature = (block: SignatureBlock, signerAddress: string) => {
    setSignatures(prev => [...prev, block]);
    setPublicKeyMap(prev => ({ ...prev, [block.signerId]: signerAddress }));
    setCurrentSignerIndex(i => i + 1);
    addLog(`Added manual signature for ${block.signerId}`);
  };

  // Verify entire chain (traverse backwards)
  const verifyChain = async (): Promise<{ isValid: boolean; failedAt?: number; reason?: string }> => {
    // local verification using same logic as backend would
    for (let i = signatures.length - 1; i >= 0; i--) {
      const block = signatures[i];
      const signerAddress = publicKeyMap[block.signerId];
      if (!signerAddress) {
        addLog(`Verification failed: unknown signerId ${block.signerId}`);
        return { isValid: false, failedAt: i, reason: `unknown signerId ${block.signerId}` };
      }

      const toHash = i === 0 ? payload : { payload, signature: signatures[i - 1] };
      const expectedHash = computeHash(toHash);
      if (expectedHash.toLowerCase() !== block.signedHash.toLowerCase()) {
        addLog(`Verification failed: signedHash mismatch at index ${i}`);
        return { isValid: false, failedAt: i, reason: 'signedHash_mismatch' };
      }

      try {
  const recovered = verifyMessage(getBytes(block.signedHash), block.signature);
        if (recovered.toLowerCase() !== signerAddress.toLowerCase()) {
          addLog(`Verification failed: invalid signature at index ${i}`);
          return { isValid: false, failedAt: i, reason: 'signature_invalid' };
        }
      } catch (e: any) {
        addLog(`Verification error at index ${i}: ${e?.message}`);
        return { isValid: false, failedAt: i, reason: 'signature_invalid' };
      }
    }
    addLog('Verification succeeded: entire chain valid');
    return { isValid: true };
  };

  const onVerifyClick = async () => {
    const res = await verifyChain();
    console.log('verify result', res);
  };

  // Export document JSON
  const exportDocumentJSON = () => {
    const doc: DocumentData = { payload, signatures };
    const blob = new Blob([JSON.stringify({ payload, signatures }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'signed-document.json';
    a.click();
    URL.revokeObjectURL(url);
    addLog('Exported document JSON');
  };

  // Quick UI for editing signer addresses (publicKeyMap)
  const updatePublicKey = (signerId: string, address: string) => {
    setPublicKeyMap(prev => ({ ...prev, [signerId]: address }));
  };

  return (
    <div className="min-h-screen bg-slate-50 p-6">
      <div className="max-w-4xl mx-auto bg-white shadow-md rounded-2xl p-6">
        <h1 className="text-2xl font-bold mb-4">Secure Signature Traversal — Wallet Frontend</h1>

        <section className="mb-6">
          <h2 className="text-lg font-semibold">Wallet</h2>
          <div className="flex gap-3 items-center mt-2">
            <div className="text-sm text-slate-700">Connected account: <span className="font-mono text-xs">{account ?? '—'}</span></div>
            {!account ? (
              <button onClick={connectWallet} className="px-3 py-1 bg-emerald-500 text-white rounded">Connect Wallet</button>
            ) : (
              <button onClick={disconnectWallet} className="px-3 py-1 bg-rose-500 text-white rounded">Disconnect</button>
            )}
            <button onClick={resetDocument} className="px-3 py-1 bg-gray-200 rounded">Reset Document</button>
          </div>
        </section>

        <section className="mb-6">
          <h2 className="text-lg font-semibold">Payload</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-2">
            <div>
              <label className="block text-xs text-slate-600">Document ID</label>
              <input className="w-full border rounded p-2" value={payload.documentId} onChange={e => setPayload(p => ({ ...p, documentId: e.target.value }))} />
            </div>
            <div>
              <label className="block text-xs text-slate-600">Content</label>
              <input className="w-full border rounded p-2" value={payload.content} onChange={e => setPayload(p => ({ ...p, content: e.target.value }))} />
            </div>
          </div>
        </section>

        <section className="mb-6">
          <h2 className="text-lg font-semibold">Signer Configuration</h2>
          <div className="mb-4">
            <label className="block text-xs text-slate-600 mb-2">Number of Signers</label>
            <input 
              type="number" 
              min="1" 
              max="10" 
              className="w-32 border rounded p-2" 
              value={signerCount} 
              onChange={e => updateSignerCount(Math.max(1, parseInt(e.target.value) || 1))} 
            />
          </div>
          <div className="space-y-2">
            <label className="block text-xs text-slate-600">Signer Names</label>
            {signerOrder.map((name, idx) => (
              <div key={idx} className="flex gap-2 items-center">
                <span className="w-16 text-sm text-slate-600">#{idx + 1}:</span>
                <input 
                  className="flex-1 border rounded p-2 text-sm" 
                  value={name} 
                  onChange={e => updateSignerName(idx, e.target.value)} 
                  placeholder={`Signer ${idx + 1} name`}
                />
              </div>
            ))}
          </div>
        </section>

        <section className="mb-6">
          <h2 className="text-lg font-semibold">Signer Order</h2>
          <div className="flex gap-2 mt-2 items-center">
            {signerOrder.map((s, idx) => (
              <div key={s} className={`px-3 py-1 rounded ${idx === currentSignerIndex ? 'bg-indigo-100' : 'bg-gray-100'}`}>
                <div className="text-sm font-medium">{s}</div>
                <div className="text-xs text-slate-500">{publicKeyMap[s] ?? 'address not set'}</div>
              </div>
            ))}
          </div>
          <div className="mt-3 flex gap-2">
            <button onClick={signNextWithWallet} className="px-3 py-1 bg-blue-600 text-white rounded">Sign Next with Connected Wallet</button>
            <button onClick={() => { navigator.clipboard?.writeText(JSON.stringify({ payload, signatures }, null, 2)); addLog('Copied document JSON to clipboard'); }} className="px-3 py-1 bg-gray-200 rounded">Copy Document JSON</button>
            <button onClick={exportDocumentJSON} className="px-3 py-1 bg-gray-200 rounded">Export JSON</button>
            <button onClick={onVerifyClick} className="px-3 py-1 bg-emerald-600 text-white rounded">Verify Chain</button>
          </div>
        </section>

        <section className="mb-6">
          <h2 className="text-lg font-semibold">Signatures</h2>
          <div className="mt-2 space-y-2">
            {signatures.length === 0 && <div className="text-sm text-slate-500">No signatures yet.</div>}
            {signatures.map((sig, i) => (
              <div key={i} className="border rounded p-3 bg-gray-50">
                <div className="flex justify-between items-start">
                  <div>
                    <div className="font-medium">{sig.signerId} — index {i}</div>
                    <div className="text-xs text-slate-500">signedAt: {sig.signedAt}</div>
                    <div className="text-xs font-mono mt-1">signedHash: {sig.signedHash}</div>
                  </div>
                </div>
                <div className="mt-2 text-sm break-words">signature: <span className="font-mono text-xs">{sig.signature}</span></div>
              </div>
            ))}
          </div>
        </section>

        <section className="mb-6">
          <h2 className="text-lg font-semibold">Public Key Map (editable)</h2>
          <div className="mt-2 grid gap-2">
            {signerOrder.map(s => (
              <div key={s} className="flex gap-2">
                <div className="w-40 text-sm font-medium">{s}</div>
                <input className="flex-1 border rounded p-2 text-sm" value={publicKeyMap[s] ?? ''} onChange={e => updatePublicKey(s, e.target.value)} placeholder="0x... address" />
              </div>
            ))}
          </div>
        </section>

        <section>
          <h2 className="text-lg font-semibold">Activity Log</h2>
          <div className="mt-2 max-h-40 overflow-auto border rounded p-2 bg-white">
            {log.length === 0 && <div className="text-sm text-slate-500">No activity yet.</div>}
            <ul className="text-xs space-y-1">
              {log.map((l, i) => <li key={i} className="break-words">{l}</li>)}
            </ul>
          </div>
        </section>

      </div>

      <footer className="max-w-4xl mx-auto text-xs text-slate-500 mt-4">Tip: use the same connected wallet to sign sequentially or paste addresses into the public key map. This demo runs verification locally in the browser using ethers.js.</footer>
    </div>
  );
}
