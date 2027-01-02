# Round 20: rules, fixed before the fix is built (on bd54264d)

Question: when a call is interrupted, and breaks as it cleans up, who hears of it?

KEEP a fix if all of these hold:
1. Of each kind of call (listener, extension, broker, participant, `use`) and each end (its time is up, its caller leaves), at once and after the grace, the defect is told once, or is in the `Exit` of whoever asked.
2. Nobody waits longer than before: a second at most for a call with a limit.
3. TLC finds no error in a model of it, and finds one in main and in each way that was turned down.
4. Every existing test passes unedited, but for one that demands the loss.
5. No new option, and no field that only says that a call was given up.

DROP a part that tells a defect twice, or that tells of what its caller has caught.
