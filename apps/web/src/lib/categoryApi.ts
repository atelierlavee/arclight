// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

export type Category = {
  id: number;
  slug: string;
  label: string;
  position: number;
  total: number;
  representativeItemId: number | null;
  cover: string | null;
  /** Which part of the cover the tile shows, 0-100 each. Display only. */
  coverPositionX: number;
  coverPositionY: number;
  /** Zoom percentage on top of the cover fit, 100-300. Display only. */
  coverScale: number;
};

export async function fetchCategories(): Promise<{ categories: Category[] }> {
  const res = await fetch("/api/categories");
  if (!res.ok) throw new Error(`Failed to load categories: ${res.status}`);
  return res.json();
}
