;;; infocast-test.el --- ERT suite for InfoCast Emacs host -*- lexical-binding: t; -*-

;;; Code:

(require 'ert)
(require 'infocast)

(ert-deftest infocast-test-registers-capability-scoped-rpcs ()
  "All `infocast.*' RPC handlers register cleanly on `effect-ui-commands'."
  (infocast-register-handlers)
  (dolist (method '("infocast.renderTextStage"
                    "infocast.showRepoAnchor"
                    "infocast.renderVisualStage"
                    "infocast.showPdfAnchor"
                    "infocast.renderCanvasStage"
                    "infocast.openExercise"
                    "infocast.askTutor"
                    "infocast.listOrgBacklinks"
                    "infocast.openOrgNode"
                    "infocast.copyOrgLink"
                    "infocast.updateAmbientHud"
                    "infocast.clearStage"))
    (should (gethash method effect-ui-commands--custom-handlers))))

(ert-deftest infocast-test-render-text-stage-focus-and-callouts ()
  "Synthetic text stage renders lines, dims unfocused lines, and attaches callouts."
  (let ((buf (infocast-stage-render-text
              '((stageId . "retry")
                (stageKind . "code")
                (title . "retry.ts")
                (lang . "text")
                (infocastLink . "infocast:demo#s1@w3")
                (lines . (((id . "l1") (text . "const a = 1") (focused . :json-false) (changed . :json-false))
                          ((id . "l2") (text . "const b = 2") (focused . t) (changed . t))))
                (callouts . (((target . "l2") (text . "Changed here") (style . "info"))))))))
    (unwind-protect
        (with-current-buffer buf
          (should (string-match-p "const a = 1" (buffer-string)))
          (should (string-match-p "const b = 2" (buffer-string)))
          (should (equal infocast-stage-current-link "infocast:demo#s1@w3"))
          ;; At least 3 overlays: 1 shadow dim, 1 changed highlight, 1 callout after-string
          (should (>= (length infocast-stage--overlays) 3))
          (should (cl-some (lambda (ov) (eq (overlay-get ov 'face) 'shadow))
                           infocast-stage--overlays))
          (should (cl-some (lambda (ov)
                             (and (stringp (overlay-get ov 'after-string))
                                  (string-match-p "Changed here" (overlay-get ov 'after-string))))
                           infocast-stage--overlays)))
      (kill-buffer buf))))

(ert-deftest infocast-test-ambient-hud-and-global-transport ()
  "Ambient HUD formats cleanly and `C-c I' transport bindings are installed."
  (let ((hud (infocast-format-ambient-hud
              '((active . t)
                (playing . t)
                (speed . 1.5)
                (timeMs . 74000)
                (durationMs . 200000)
                (sectionTitle . "Retry Schedules")
                (looping . t)
                (pendingCheckpoints . 2)))))
    (should (string-match-p "▶" hud))
    (should (string-match-p "1.5x" hud))
    (should (string-match-p "01:14/03:20" hud))
    (should (string-match-p "2 cp" hud)))
  (should (equal (infocast-format-ambient-hud '((active . :json-false))) ""))
  (should (eq (keymap-lookup infocast-transport-map "SPC") #'infocast-global-toggle-play))
  (should (eq (keymap-lookup infocast-transport-map "+") #'infocast-global-speed-up))
  (should (eq (keymap-lookup infocast-transport-map ",") #'infocast-global-scrub-back))
  (should (eq (keymap-lookup infocast-transport-map "r") #'infocast-global-rewind-sentence)))

(ert-deftest infocast-test-org-link-protocol-and-copy ()
  "Custom `infocast:' Org link type is registered and copy pushes to kill-ring."
  (should (assoc "infocast" org-link-parameters))
  (let ((formatted (infocast-org-copy-link "infocast:effect-v4#01@w12" "Retry Schedules")))
    (should (equal formatted "[[infocast:effect-v4#01@w12][Retry Schedules]]"))
    (should (equal (car kill-ring) formatted)))
  ;; Read-only backlinks gracefully returns empty vector when org-roam is not loaded
  (should (equal (infocast-org-list-backlinks "effect-v4" "01" '("effect.retry")) [])))

(ert-deftest infocast-test-tutor-graceful-fallback ()
  "Tutor falls back cleanly to `*InfoCast Tutor Prompt*' when no agent-shell is active."
  (let ((res (infocast-tutor-ask '((cwd . "/tmp") (prompt . "Explain Schedule.exponential")))))
    (should (equal (alist-get 'buffer res) "*InfoCast Tutor Prompt*"))
    (with-current-buffer "*InfoCast Tutor Prompt*"
      (should (string-match-p "Schedule.exponential" (buffer-string))))
    (kill-buffer "*InfoCast Tutor Prompt*")))

(provide 'infocast-test)
;;; infocast-test.el ends here
