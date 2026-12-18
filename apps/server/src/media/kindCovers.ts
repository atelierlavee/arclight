// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import path from "node:path";
import { KIND_COVERS_DIR } from "./cache.js";

/** Where a category's cover is kept; covers set before category editing was removed still show. */
export function kindCoverPath(fileName: string): string {
  return path.join(KIND_COVERS_DIR, fileName);
}
