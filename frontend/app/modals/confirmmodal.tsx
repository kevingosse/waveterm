// Copyright 2026, Wavelet contributors
// SPDX-License-Identifier: Apache-2.0

import { Button } from "@/app/element/button";
import { FlexiModal } from "@/app/modals/modal";
import { useReturnFocus } from "@/app/modals/modalfocus";
import { modalsModel } from "@/app/store/modalmodel";

type ConfirmModalProps = {
    message: string;
    okLabel?: string;
    cancelLabel?: string;
    onOk: () => void;
};

// Escape closes it through the global key handler, which pops the modal without calling anything, so declining needs
// no callback.
const ConfirmModal = ({ message, okLabel = "Ok", cancelLabel = "Cancel", onOk }: ConfirmModalProps) => {
    useReturnFocus();

    const accept = () => {
        modalsModel.popModal();
        onOk();
    };

    return (
        <FlexiModal className="max-w-[520px]" onClickBackdrop={() => modalsModel.popModal()}>
            <div className="mx-2 mb-4 text-primary">{message}</div>
            <footer className="modal-footer">
                <Button className="grey ghost" onClick={() => modalsModel.popModal()}>
                    {cancelLabel}
                </Button>
                <Button autoFocus={true} onClick={accept}>
                    {okLabel}
                </Button>
            </footer>
        </FlexiModal>
    );
};

ConfirmModal.displayName = "ConfirmModal";

export { ConfirmModal };
