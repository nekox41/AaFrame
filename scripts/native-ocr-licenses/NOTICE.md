# AaFrame native OCR: notices and origin

The detector/recognizer are the fine-tuned PP-OCRv6 tiny assets by Warframe-PPOCR, based on PaddleOCR (PaddlePaddle Authors, Apache-2.0). The same model bytes and corresponding notices originate from AaFrame v0.2.21. The model card and original third-party notices accompany these models. The Rust preprocessing/DB/CTC behaviour was compared with RapidOCR 3.10.0 (RapidAI, Apache-2.0); Python/OpenCV/RapidOCR binaries are not included in this native OCR stage.

ONNX Runtime 1.32.0 CPU (Microsoft Corporation, MIT) retains its license and third-party notices. Rust binding license notices: ort and ort-sys 2.0.0-rc.15 (MIT option), libloading 0.9.1 (ISC), smallvec 1.16.7 and windows-link 0.2.1 (MIT option). Decoder and model-hash dependencies (zune-jpeg/core, png, sha2 and their relevant selected supporting crates) also retain their license text; MIT option is used where available. These texts cover native OCR-specific dependencies, not every dependency of the final AaFrame application; reconcile with the exact final dependency lock.

The official Windows x64 CPU onnxruntime 1.32.0 wheel from PyPI is the pinned source for the ORT binary and both matching notice files. Only three files are extracted; no Python package is installed or redistributed. The ORT DLL hash matches the previously validated v0.2.21 binary exactly.

MSVC CRT DLLs are required at runtime but **not redistributed in this stage**; eligibility to redistribute the old app-local DLLs was not established. Users who lack a compatible VC++ x64 runtime must install the official Microsoft package themselves: https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist . Neither the installer nor the runtime DLLs are bundled or automatically installed. Windows 10+ supplies UCRT system components. Native loading must use a trusted absolute DLL path and Windows system dependency paths.

Warframe is the property of Digital Extremes and its respective rights holders. The model card does not license underlying game artwork or screenshots; none are included here.
