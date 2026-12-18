// Copyright 2025, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
// Modified by the Wavelet fork; modifications Copyright 2026, Wavelet contributors.

import { Button } from "@/app/element/button";
import { FlexiModal } from "@/app/modals/modal";
import { useReturnFocus } from "@/app/modals/modalfocus";
import { modalsModel } from "@/app/store/modalmodel";

import { ReactNode } from "react";

const MessageModal = ({ children }: { children: ReactNode }) => {
    useReturnFocus();

    function closeModal() {
        modalsModel.popModal();
    }

    return (
        <FlexiModal className="min-w-[400px] max-w-[520px]" onClickBackdrop={() => closeModal()}>
            <div className="mx-2 mb-4 text-primary">{children}</div>
            <footer className="modal-footer">
                <Button autoFocus={true} onClick={() => closeModal()}>
                    Ok
                </Button>
            </footer>
        </FlexiModal>
    );
};

MessageModal.displayName = "MessageModal";

export { MessageModal };
