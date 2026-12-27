"use client";

import { Download, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/** Download guidance only: opening setup must not change the active chat route. */
export function LocalAISetupContent() {
  return (
    <div className="space-y-4 text-sm">
      <ol className="list-decimal space-y-2 pl-5 text-muted-foreground">
        <li>Install Ollama, the app that runs the AI on your computer.</li>
        <li>Download Qwen3.5 4B in Ollama. The model needs about 3.4 GB of storage.</li>
        <li>Connect it to a Rearvy installation running on your computer.</li>
      </ol>
      <p className="text-muted-foreground">
        A one-click connection from the hosted Rearvy website is not available yet.
        Downloading the model alone does not change this chat&apos;s provider.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button asChild size="sm">
          <a href="https://ollama.com/download" target="_blank" rel="noopener noreferrer">
            <Download aria-hidden="true" />
            Download Ollama
          </a>
        </Button>
        <Button asChild variant="outline" size="sm">
          <a href="https://ollama.com/library/qwen3.5:4b" target="_blank" rel="noopener noreferrer">
            Model setup guide
            <ExternalLink aria-hidden="true" />
          </a>
        </Button>
      </div>
    </div>
  );
}

export function LocalAISetupDialog({
  open,
  onOpenChange,
  onReturnFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onReturnFocus: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-md max-h-[85vh] overflow-y-auto"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onReturnFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Run local Rearvy AI</DialogTitle>
          <DialogDescription>
            Run the model on your own computer without hosted AI API fees.
            Speed depends on your hardware.
          </DialogDescription>
        </DialogHeader>
        <LocalAISetupContent />
      </DialogContent>
    </Dialog>
  );
}
