import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("verify", ROOT / "scripts/verify-native-release-candidate.py")
verify = importlib.util.module_from_spec(spec)
spec.loader.exec_module(verify)


class ArchiveTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.repo = Path(self.temp.name)
        (self.repo / "scripts").mkdir()
        (self.repo / "src").mkdir()
        (self.repo / "LICENSE").write_bytes(b"synthetic license")
        (self.repo / "src/wm-worker.cjs").write_bytes(b"synthetic wm worker")
        pe = bytearray(90)
        pe[:2] = b"MZ"
        pe[60] = 64
        pe[64:70] = b"PE\x00\x00\x64\x86"
        pe[88:90] = b"\x0b\x02"
        self.pe = bytes(pe)
        self.files = {"aa-warframe.exe": self.pe, "WebView2Loader.dll": self.pe,
                      "LICENSE": b"synthetic license"}
        import hashlib
        pins = []
        for name in ("det.onnx", "rec.onnx", "keys.txt", "manifest.json"):
            data = name.encode()
            pins.append({"path": "models/" + name, "bytes": len(data),
                         "sha256": hashlib.sha256(data).hexdigest()})
            self.files["runtime/ocr-native/models/" + name] = data
        pins.append({"path": "onnxruntime.dll", "bytes": len(self.pe),
                     "sha256": hashlib.sha256(self.pe).hexdigest()})
        self.files["runtime/ocr-native/onnxruntime.dll"] = self.pe
        (self.repo / "scripts/native-ocr-assets.json").write_text(json.dumps({"files": pins}))
        (self.repo / "scripts/market-node-assets.json").write_text(json.dumps({
            "node.exe": {"bytes": len(self.pe), "sha256": hashlib.sha256(self.pe).hexdigest()},
            "node-LICENSE.txt": {"bytes": 1, "sha256": hashlib.sha256(b"L").hexdigest()}}))

    def gate(self, changes=None, omit=None, transition=False):
        file = self.repo / "candidate.zip"
        files = {**self.files, **(changes or {})}
        with ZipFile(file, "w") as z:
            for path, data in files.items():
                if path != omit:
                    z.writestr(path, data)
        return verify.check_archive(self.repo, file, transition)

    def test_native_exact_allowlist(self):
        result = self.gate()
        self.assertTrue(result["targetMet"])
        self.assertFalse(result["marketNodeRetained"])

    def test_missing_model_rejected(self):
        with self.assertRaisesRegex(ValueError, "misses required"):
            self.gate(omit="runtime/ocr-native/models/det.onnx")

    def test_stale_and_mutated_runtime_rejected(self):
        for path in ("runtime/python.exe", "runtime/ocr/models/det.onnx", "../LICENSE",
                     "Runtime/ocr-native/models/det.onnx", "runtime/wm-session.bin"):
            with self.subTest(path=path), self.assertRaises(ValueError):
                self.gate({path: b"x"})
        with self.assertRaisesRegex(ValueError, "Pinned entry mismatch"):
            self.gate({"runtime/ocr-native/models/det.onnx": b"different"})

    def test_rejects_stale_vc_runtime_pin(self):
        import hashlib
        path = self.repo / "scripts/native-ocr-assets.json"
        pins = json.loads(path.read_text())
        pins["files"].append({"path": "vcruntime140.dll", "bytes": len(self.pe),
                              "sha256": hashlib.sha256(self.pe).hexdigest()})
        path.write_text(json.dumps(pins))
        with self.assertRaisesRegex(ValueError, "Only the reviewed official ORT"):
            self.gate({"runtime/ocr-native/vcruntime140.dll": self.pe})

    def test_wrong_pe_rejected(self):
        with self.assertRaisesRegex(ValueError, "Invalid PE"):
            self.gate({"aa-warframe.exe": b"broken"})

    def test_market_transition_is_explicit_and_pinned(self):
        market = {"runtime/node.exe": self.pe, "runtime/node-LICENSE.txt": b"L",
                  "runtime/wm-worker.cjs": b"synthetic wm worker"}
        with self.assertRaises(ValueError):
            self.gate(market)
        self.assertTrue(self.gate(market, transition=True)["marketNodeRetained"])
        with self.assertRaisesRegex(ValueError, "Pinned entry mismatch"):
            self.gate({**market, "runtime/wm-worker.cjs": b"stale"}, transition=True)


if __name__ == "__main__":
    unittest.main()
