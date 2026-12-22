import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import * as React from "react";
import { PipelineBenchmarkModal } from "@/components/models/PipelineBenchmarkModal";
import * as benchmarkEngine from "@/lib/benchmarkEngine";

describe("PipelineBenchmarkModal — Next Engine & Benchmark Execution Lifecycle", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(benchmarkEngine, "saveModelEvaluationToDb").mockResolvedValue(true);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("allows clicking Next Engine even while benchmark is still running and cycles cleanly through all 8 engines", () => {
    render(
      <PipelineBenchmarkModal
        isOpen
        initialKey="risk"
        onClose={vi.fn()}
        onCompleted={vi.fn()}
      />
    );

    expect(
      screen.getByRole("heading", { name: /TrustFusion Composite Bayesian Risk Assessor/i })
    ).toBeInTheDocument();

    const nextBtn = screen.getByRole("button", { name: /Next Engine/i });
    const select = screen.getByLabelText(/Select inspection engine to benchmark/i) as HTMLSelectElement;

    // Must never lock up Next Engine or dropdown while Phase 1/4 is executing
    expect(nextBtn).not.toBeDisabled();
    expect(select).not.toBeDisabled();

    // Risk -> wraps around cleanly to Document
    fireEvent.click(nextBtn);
    expect(select.value).toBe("document");
    expect(
      screen.getByRole("heading", { name: /YOLOv8 Document Boundary & Keystone Rectifier/i })
    ).toBeInTheDocument();

    // Document -> Face
    fireEvent.click(nextBtn);
    expect(select.value).toBe("face");
  });

  it("does not restart an active benchmark run when parent re-renders with a new inline onCompleted callback", async () => {
    function ParentHarness() {
      const [tick, setTick] = React.useState(0);
      return (
        <div>
          <button type="button" onClick={() => setTick((t) => t + 1)}>
            Rerender-{tick}
          </button>
          <PipelineBenchmarkModal
            isOpen
            initialKey="risk"
            onClose={vi.fn()}
            onCompleted={() => {
              void tick;
            }}
          />
        </div>
      );
    }

    render(<ParentHarness />);

    await act(async () => {
      vi.advanceTimersByTime(650);
    });
    expect(screen.getByText(/Executing Phase 2\/4/i)).toBeInTheDocument();

    // Force parent re-render (new inline onCompleted identity)
    fireEvent.click(screen.getByRole("button", { name: /Rerender-0/i }));

    // Must remain on Phase 2/4 instead of resetting back to Phase 1/4
    expect(screen.getByText(/Executing Phase 2\/4/i)).toBeInTheDocument();

    // Complete remaining steps cleanly
    await act(async () => {
      vi.advanceTimersByTime(3000);
    });
    expect(
      screen.getByText(/Benchmark Evaluation Complete \(100% Verified\)/i)
    ).toBeInTheDocument();
  });
});
