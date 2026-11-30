import { useEffect, useRef, useState } from 'react';
import type { Product } from '../../shared/changelog.js';
import { api } from './api.js';
const path = '/api/changelog';
export function ProductDialog({
  onAdd,
  onClose,
}: {
  onAdd: (product: Product) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  async function add() {
    setBusy(true);
    try {
      onAdd(await api<Product>(path + '/products', 'POST', { name }));
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      aria-label="Add product"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <h2>Add product</h2>
        <label>
          Product name
          <input
            required
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <div className="changelog-actions">
          <button disabled={busy}>Add</button>
          <button type="button" disabled={busy} onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </dialog>
  );
}
