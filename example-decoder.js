export function decoder(ctx, entries) {
  const decodedKey = entries.key.toString();
  entries.key = decodedKey;
  const decodedValue = entries.value.toString();
  entries.value = decodedValue;
  return entries;
}
/*
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

// Load Pear generated schema
const spec = require(
  path.resolve(
    "/Users/raisinten/Desktop/git/pear/spec/db"
  )
);

const SCHEMA_VERSION = spec.versions.schema;


function hex(buf) {
  return Buffer.from(buf).toString("hex");
}


export async function decoder(ctx, entry) {
  const key = Buffer.from(entry.key);
  const value = Buffer.from(entry.value);

  const prefix = key[0];

  const collection =
    spec.collections.find(c => c.id === prefix);

  if (!collection) {
    return {
      unknownCollection: prefix,
      key: hex(key),
      value: hex(value)
    };
  }

  try {
    const record = collection.reconstruct(
      SCHEMA_VERSION,
      key,
      value
    );

    return {
      collection: collection.name,
      collectionId: collection.id,
      keyPrefix: prefix,

      valueHeader: {
        collectionType: value[0],
        collectionVersion: value[1]
      },

      record,

      display: JSON.stringify(record, null, 2)
    };

  } catch (err) {
    return {
      collection: collection.name,
      error: err.message,
      raw: {
        key: hex(key),
        value: hex(value)
      }
    };
  }
}
*/
