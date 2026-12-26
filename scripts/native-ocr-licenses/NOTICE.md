# AaFrame native OCR: notices and origin

The detector/recognizer are the fine-tuned PP-OCRv6 tiny assets by Warframe-PPOCR, based on PaddleOCR (PaddlePaddle Authors, Apache-2.0). The same model bytes and corresponding notices originate from AaFrame v0.2.21. The model card and original third-party notices accompany these models. The Rust preprocessing/DB/CTC behaviour was compared with RapidOCR 3.10.0 (RapidAI, Apache-2.0); Python/OpenCV/RapidOCR binaries are not included in this native OCR stage.

ONNX Runtime 1.32.0 CPU (Microsoft Corporation, MIT) retains its license and third-party notices. Rust binding license notices: ort and ort-sys 2.0.0-rc.15 (MIT option), libloading 0.9.1 (ISC), smallvec 1.16.7 and windows-link 0.2.1 (MIT option). These texts cover the native OCR-specific dependencies, not every dependency of the final AaFrame application.

The four pinned x64 MSVC runtime files are unchanged binaries from the v0.2.21 release; they are not licensed under the AaFrame MIT license. Before public redistribution, the release maintainer must verify the applicable Visual Studio Distributable Code terms, publisher/source and REDIST eligibility (https://learn.microsoft.com/en-us/cpp/windows/redistributing-visual-cpp-files and https://learn.microsoft.com/en-us/cpp/windows/determining-which-dlls-to-redistribute). Windows 10+ supplies UCRT system components; no system DLLs are copied. This development staging script does not install or update a runtime on the machine and is not evidence that the distribution right has been verified.

Warframe is the property of Digital Extremes and its respective rights holders. The model card does not license underlying game artwork or screenshots; none are included here.
