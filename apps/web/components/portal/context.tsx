'use client';
import { createContext, useContext } from 'react';

export interface PortalMe { id: string; email: string; fullName: string; organizationName: string; company: { id: string; name: string; taxCode: string } }
export const PortalContext = createContext<{ me: PortalMe | null; signedIn: () => Promise<void>; logout: () => Promise<void> }>(null as any);
export const usePortal = () => useContext(PortalContext);
