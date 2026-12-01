// Every tablet that has an NFC tag, and the area it belongs in.
//
// Only IDs listed here are accepted: the /found page and the report API
// reject anything else.
//
// To add a tablet: add a line below, commit and push (it redeploys), then
// write https://YOUR-ADDRESS/found?id=NEWID onto the tablet's NFC tag.

export const TABLETS = {
  SEW01: "Sewing",
  SEW02: "Sewing",
  SEW03: "Sewing",
  CUT01: "Cutting",
  CUT02: "Cutting",
  WH01: "Warehouse",
};
