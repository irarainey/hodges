import { dlopen, ptr, toBuffer } from "bun:ffi";
import { isAbsolute, join } from "node:path";

function windowsLibraries() {
  const systemRoot = process.env.SystemRoot ?? process.env.SYSTEMROOT;
  if (
    process.platform !== "win32" ||
    process.arch !== "x64" ||
    !systemRoot ||
    !isAbsolute(systemRoot)
  )
    throw new Error("Windows x64 DPAPI is required.");
  const system = join(systemRoot, "System32");
  const signature = {
    args: ["ptr", "ptr", "ptr", "ptr", "ptr", "u32", "ptr"],
    returns: "i32",
  } as const;
  return {
    crypt: dlopen(join(system, "crypt32.dll"), {
      CryptProtectData: signature,
      CryptUnprotectData: signature,
    }),
    heap: dlopen(join(system, "kernel32.dll"), {
      LocalFree: { args: ["ptr"], returns: "ptr" },
    }),
  };
}

let libraries: ReturnType<typeof windowsLibraries> | undefined;
const uiForbidden = 1; // CRYPTPROTECT_UI_FORBIDDEN; never use machine scope.

export function dpapi(operation: "Protect" | "Unprotect", input: Buffer) {
  libraries ??= windowsLibraries();
  const { crypt, heap } = libraries;
  if (!input.length) throw new Error("Empty Windows credential data.");
  // x64 DATA_BLOB: DWORD length, four padding bytes, then a pointer.
  // Inline the input after the struct so both stay alive across the FFI call.
  const source = Buffer.alloc(16 + input.length);
  const output = Buffer.alloc(16);
  source.writeUInt32LE(input.length);
  source.writeBigUInt64LE(BigInt(ptr(source, 16)), 8);
  input.copy(source, 16);
  let address = 0n;
  let bytes: Buffer | undefined;
  try {
    const ok = crypt.symbols[`Crypt${operation}Data`](
      source,
      null,
      null,
      null,
      null,
      uiForbidden,
      output,
    );
    if (!ok) throw new Error("Windows credential protection failed.");
    address = output.readBigUInt64LE(8);
    const length = output.readUInt32LE();
    if (!address || !length)
      throw new Error("Windows credential protection returned no data.");
    bytes = toBuffer(address, 0, length);
    return Buffer.from(bytes);
  } finally {
    source.fill(0);
    bytes?.fill(0);
    if (address) heap.symbols.LocalFree(address);
  }
}
