const mongoose = require("mongoose");

const SignedSchema = new mongoose.Schema({
  pdfId: String,
  originalHash: String,
  signedHash: String,
  fields: Array,
  signedFilename: String,
  createdAt: { type: Date, default: Date.now },
});

const SignedDoc = mongoose.model("SignedDoc", SignedSchema);
module.exports = SignedDoc;
