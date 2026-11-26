#pragma once
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <vector>

inline uint64_t hash64(uint64_t x) {
    x += 0x9e3779b97f4a7c15ULL;
    x = (x ^ (x >> 30)) * 0xbf58476d1ce4e5b9ULL;
    x = (x ^ (x >> 27)) * 0x94d049bb133111ebULL;
    return x ^ (x >> 31);
}

class Bloom {
    struct alignas(64) Block { std::array<uint8_t,64> bytes{}; };
    static_assert(sizeof(Block) == 64);
    bool blocked;
    int hashes;
    size_t count;
    std::vector<Block> storage;
    uint8_t& byte(size_t i) { return storage[i/128].bytes[(i%128)/2]; }

public:
    uint64_t lines = 0;
    Bloom(size_t counters, int k, bool useBlocks)
        : blocked(useBlocks), hashes(k),
          count(useBlocks ? ((counters+127)/128)*128 : counters),
          storage((count+127)/128) {}
    static size_t sized(int n, int k, double p) {
        return size_t(std::ceil(-n * k / std::log1p(-std::exp(std::log(p)/k))));
    }
    size_t counters() const { return count; }
    size_t bytes() const { return storage.capacity()*sizeof(Block); }
    const void* address() const { return storage.data(); }
    std::array<size_t,8> positions(uint64_t id) const {
        std::array<size_t,8> result{};
        size_t base = blocked ? (hash64(id) % storage.size()) * 128 : 0;
        for (int i=0;i<hashes;++i)
            result[i] = base + hash64(id ^ hash64(i+1)) % (blocked ? 128 : count);
        return result;
    }
    int read(size_t i) const {
        return (storage[i/128].bytes[(i%128)/2] >> ((i%2)*4)) & 15;
    }
    void write(size_t i, int value) {
        unsigned shift=(i%2)*4;
        auto& packed=byte(i);
        packed=uint8_t((packed & ~(15u<<shift)) | (unsigned(value)<<shift));
    }
    int operation(uint64_t id, bool increment, bool measure=true) {
        auto positionsForPage=positions(id);
        int minimum=15;
        for (int i=0;i<hashes;++i) {
            size_t slot=positionsForPage[i];
            minimum=std::min(minimum,read(slot));
            if (measure) {
                bool newLine=true;
                for (int j=0;j<i;++j) newLine &= positionsForPage[j]/128 != slot/128;
                lines+=newLine;
            }
        }
        if (!increment || minimum==15) return minimum;
        // A duplicate slot stops matching the minimum after its first update.
        for (int i=0;i<hashes;++i)
            if (read(positionsForPage[i])==minimum) write(positionsForPage[i],minimum+1);
        return minimum+1;
    }
    void cool() {
        lines += storage.size();
        for (auto& block:storage)
            for (auto& packed:block.bytes)
                packed=uint8_t((packed>>1)&0x77); // clear bits crossing nibble boundaries
    }
    void reset() { std::fill(storage.begin(),storage.end(),Block{}); lines=0; }
};

