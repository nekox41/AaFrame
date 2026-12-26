"""Use the release worker unchanged, with ORT runtime telemetry disabled."""
import os
import runpy
import sys

import onnxruntime

# This disables ORT telemetry, not network access for every dependency.
# Execute the benchmark in a machine/profile with external egress blocked.
onnxruntime.disable_telemetry_events()
worker = os.environ.pop("AA_OCR_BASELINE_WORKER")
sys.argv[:] = [worker]
runpy.run_path(worker, run_name="__main__")
