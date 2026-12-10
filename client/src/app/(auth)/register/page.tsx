'use client';

import { useState } from 'react';
import UserRegister from './UserRegister';
import OrgRegister from './OrgRegister';

export default function RegisterPage() {
  const [tab, setTab] = useState<'user' | 'org'>('user');

  const tabSwitcher = (
    <div className="inline-flex p-1 bg-slate-100/90 rounded-full border border-slate-200 shadow-sm">
      <button
        type="button"
        onClick={() => setTab('user')}
        className={`px-4 py-1.5 rounded-full text-[10px] font-bold uppercase tracking-wider transition-all cursor-pointer ${
          tab === 'user' ? 'bg-white text-brand shadow-sm' : 'text-slate-500 hover:text-slate-900'
        }`}
      >
        User
      </button>
      <button
        type="button"
        onClick={() => setTab('org')}
        className={`px-4 py-1.5 rounded-full text-[10px] font-bold uppercase tracking-wider transition-all cursor-pointer ${
          tab === 'org' ? 'bg-white text-brand shadow-sm' : 'text-slate-500 hover:text-slate-900'
        }`}
      >
        Organization
      </button>
    </div>
  );

  return tab === 'user'
    ? <UserRegister topSlot={tabSwitcher} />
    : <OrgRegister topSlot={tabSwitcher} />;
}
