# Live dictation

Enable Voice Input and select a provider and recognition language in DSH. Grant microphone permission. Focus an editable conversation, hold Alt until Listening appears, and release to finalize. The arrow offers Alt, F8, F9 or Button only. Hold the microphone button with a pointer or focus it and hold Space.

- Text is revised in place. The initial selection is preserved and dictation starts at its beginning.
- Esc withdraws the current revision-guarded span. Manual edits, blur, session changes or a disconnected device stop further writes. If the final pass fails, the last usable draft remains.
- The plugin never submits messages. Check the result before sending. Undo history belongs to DSH.
- Recognition uses the existing DSH speech provider and repeatedly submits complete 16 kHz mono WAV prefixes. Select a prepared local SenseVoice provider to keep audio local. A cloud selection may incur repeated usage.
- The recording limit is 60 seconds or the lower service limit. Release stops the microphone before final processing. Model wake-up and inference can delay results.
- Requires the DSH Web client, a secure microphone context and the conversation input and speech APIs. The package declares DSH >= 0.2.0. Isolated Web testing used 0.3.0-rc.5. System-level shortcuts, real microphones and other Host versions may behave differently.

For upgrades, keep the old directory and switch registrations in a separate profile. To roll back, disable 0.2.0 and restore the old registration. A client refresh may be necessary.
