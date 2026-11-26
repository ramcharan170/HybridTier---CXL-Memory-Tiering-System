# Viva questions

1. **What is virtual memory?** Each process sees a virtual address space. Hardware and the OS translate those addresses into physical memory locations.
2. **What is a page?** A fixed-size region of virtual memory that the OS maps as a unit.
3. **What page size do we use?** The default is 4 KiB. The simulated size can be configured.
4. **How is an address obtained?** Multiply the page ID by the page size. The result is aligned to that size.
5. **What is tiered memory?** Memory split into pools with different performance and capacity.
6. **What is DRAM?** Dynamic random-access memory. Local DRAM is the fast tier in this model.
7. **What is CXL?** Compute Express Link, an interconnect that can attach CPU-accessible memory.
8. **What is NUMA?** Non-uniform memory access. A processor may take longer to reach memory on another node.
9. **Why simulate?** A software model makes policy comparisons repeatable on a laptop.
10. **What is a hot page?** One that receives enough access activity according to a defined policy.
11. **What is frequency?** A long-lived, cooled estimate of sampled accesses.
12. **What is momentum?** A short-lived estimate that increases with recent sampled access intensity.
13. **What is cooling?** Halving stored scores so older accesses steadily lose influence.
14. **How does cooling relate to exponential decay?** After two cooling periods an old contribution has about one quarter of its initial weight, subject to integer rounding and saturation.
15. **Why track two scores?** Long history helps identify persistent use, and a short history surfaces newly intense activity.
16. **What is a Counting Bloom Filter?** A fixed size shared array of counters addressed through multiple hashes.
17. **How does GET work?** Return the smallest of the counters associated with the page.
18. **What is conservative increment?** Increase only the counters equal to the smallest value for the page.
19. **What if two hash positions agree?** The first update changes the slot away from the minimum so the duplicate probe cannot update it again.
20. **How are counters packed?** Each byte has two four-bit fields. Masks and shifts isolate each field.
21. **Why does a score stop at 15?** Four bits provide 16 possible values, from 0 through 15.
22. **What is a Bloom collision?** Two pages share one or more positions, so traffic for one can affect the estimate for another.
23. **How does blocked layout help?** It places every probe for one key in the same 64-byte block.
24. **What is spatial locality?** Near-by bytes can be served by the same fetched memory line.
25. **What is PEBS?** Intel hardware support for recording selected processor events with information such as data addresses.
26. **How is sampling done here?** C++ chooses periodic trace records and records the page and its current tier on a logical clock.
27. **What is promotion?** Moving a page from the slow tier to the fast tier.
28. **What is demotion?** Moving a resident from the fast tier to the slow tier.
29. **When does HybridTier promote?** When the sampled slow page qualifies by historical frequency or momentum and a valid migration can be scheduled.
30. **What is the second chance?** A historically hot but recently quiet page is marked and revisited for evidence of renewed accesses.
31. **What is a watermark?** A threshold on free fast frames that tells the policy when to seek room and how much room to create.
32. **How do full tiers exchange pages?** The engine coordinates the incoming and outgoing pages as one swap before exposing a new frame.
33. **How do you measure filter error?** Independent exact reference counters see the same sampled accesses and cooling. Their scores are compared with CBF estimates.
34. **What does adaptation time mean here?** The number of accesses after a marked shift until 80% of the designated new hot set is in fast memory.
35. **Why could LRU win?** A recent-use policy reacts quickly to sharp phase changes. The access latency improvement may come with higher migration cost.
36. **Why is this an OS project?** The C++ code makes page placement, replacement, pressure, and metadata trade-offs. The interface observes those decisions.

