export interface RoleIconCrop {
  x: number;
  y: number;
  size: number;
}

export interface RoleIconImageHeader {
  width: number;
  height: number;
  format: "png" | "jpeg";
}

export function roleIconDimensionError(width: number, height: number): string | null;

export function validateRoleIconImageHeader(
  bytes: Uint8Array,
  fileSize: number,
  maxBytes: number,
): RoleIconImageHeader;

export function isValidRoleIconCrop(
  crop: unknown,
  width: number,
  height: number,
): crop is RoleIconCrop;
