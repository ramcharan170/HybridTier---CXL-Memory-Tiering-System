#pragma once
#include "bloom.hpp"
#include "workload.hpp"
#include <chrono>
#include <iomanip>
#include <iostream>
#include <limits>
#include <tuple>

struct Config {
    int pages=10000, fast=2000, slow=8000, accesses=100000, page_size=4096;
    int fast_ns=80, slow_ns=160, migration_ns=800, bandwidth=0;
    int sample=1, batch=250, frequency_period=20000, momentum_period=800;
    int momentum_threshold=3, second_interval=1500, second_chance=1;
    int promo=1, demote=8, shift=50000, hashes=4, counters=0, momentum_min=1024;
    unsigned seed=42;
    double error=.001, skew=1.15;
    std::string workload="dynamic", algorithm="blocked", trace;
};

class Tracker {
    std::vector<uint8_t> exact;
    Bloom bloom;
    bool enabled, probabilistic;
public:
    Tracker(int pages,size_t slots,int hashes,bool active,bool approx,bool blocked)
        : exact(active && !approx ? pages : 0), bloom(active && approx ? slots : 0,hashes,blocked),
          enabled(active),probabilistic(approx) {}
    int get(int id,bool measure=true) {
        if (!enabled) return 0;
        return probabilistic ? bloom.operation(id,false,measure) : exact[id];
    }
    int add(int id) {
        if (!enabled) return 0;
        if (probabilistic) return bloom.operation(id,true);
        return exact[id]=uint8_t(std::min(15,exact[id]+1));
    }
    void cool() {
        if (enabled && probabilistic) bloom.cool();
        for(auto& x:exact) x>>=1;
    }
    size_t bytes() const { return exact.capacity()+bloom.bytes(); }
    size_t slots() const { return bloom.counters(); }
    uint64_t lines() const { return bloom.lines; }
};

struct Page {
    bool fast=false;
    int migration=0; // signed access ordinal of latest atomic migration
};
struct Chance {
    int marked=0, saved=0, coolingEpoch=0;
    bool sampledAgain=false;
};

class Simulator {
    const Config& c;
    bool lru, frequency, momentum, hybrid, approximate;
    std::vector<Page> pages;
    Tracker f,m;
    std::vector<Chance> chances;
    std::vector<uint8_t> queued;
    std::vector<int> candidates;
    // Direct-indexed linked list: the least recently accessed fast page is the head.
    struct Links { int previous=-1, next=-1; };
    std::vector<Links> recency;
    int oldest=-1,newest=-1;
    std::vector<int> victims;
    std::vector<int> window, ranking, view;
    std::vector<uint8_t> refF,refM, inPhaseB;
    int occupied=0,t=0,samples=0,fEpoch=0,threshold=2,tie=-1;
    int hits=0, promotions=0,demotions=0,second=0, windowHits=0, previous=0;
    int phasePlaced=0, adaptation=-1;
    double finalPlacement=0;
    uint64_t service=0,migration=0,clock=0,nextTransfer=0,lastInput=0;
    uint64_t badF=0,badM=0,errorF=0,errorM=0,compared=0;
    uint64_t fingerprint=0;
    int logBudget=0;
    bool firstFrame=true,firstEvent=true;
    std::ostream& out;

    void event(const char* kind,int page,const char* reason,bool incidental=false) {
        if(incidental && logBudget++>=8) return;
        if(!firstEvent) out<<',';
        firstEvent=false;
        out<<"{\"at\":"<<t<<",\"time_ns\":"<<clock<<",\"kind\":\""<<kind
           <<"\",\"page\":"<<page<<",\"reason\":\""<<reason<<"\"}";
    }

    bool hotF(int id,int score) const {
        return frequency && (score>threshold || (score==threshold && id<=tie));
    }
    bool hotM(int score) const { return momentum && score>=c.momentum_threshold; }

    void histogram() {
        if(!frequency) return;
        std::array<int,16> bins{};
        for(int id=0;id<c.pages;++id) ++bins[f.get(id,false)];
        int free=c.fast-occupied;
        int budget=std::max(1,c.fast-(free<c.promo ? c.demote : 0));
        threshold=2;
        tie=c.pages-1;
        for(int score=15;score>=2;--score) {
            if(bins[score]<budget) {
                budget-=bins[score];
                continue;
            }
            threshold=score;
            for(int id=0;id<c.pages;++id)
                if(f.get(id,false)==score && --budget==0){tie=id;break;}
            break;
        }
    }

    void transfer(int incoming,int outgoing) {
        int count=(incoming>=0)+(outgoing>=0);
        uint64_t serialization=c.bandwidth ? (uint64_t(c.page_size)*count+c.bandwidth-1)/c.bandwidth : 0;
        uint64_t delay=uint64_t(c.migration_ns)*count+serialization;
        migration+=delay;
        nextTransfer=clock+delay;
    }
    void markMove(int id,bool fast,const char* reason) {
        auto& page=pages[id];
        page.fast=fast;
        page.migration=fast?t:-t;
        occupied+=fast?1:-1;
        if(!chances.empty()) chances[id]={};
        if(inPhaseB[id]) phasePlaced+=fast?1:-1;
        if(fast) ++promotions; else ++demotions;
        event(fast?"promote":"demote",id,reason);
    }
    bool ready() const { return c.bandwidth==0 || clock>=nextTransfer; }

    void enqueue(int id,int ms) {
        if(queued[id]) return;
        queued[id]=1;
        candidates.push_back(id);
        event("candidate",id,hotM(ms)?"momentum threshold met":"frequency threshold met",true);
    }

    void process() {
        if(!frequency && !momentum) return;
        histogram();
        bool pressure=c.fast-occupied<c.promo || (occupied==c.fast && !candidates.empty());
        victims.clear();
        for(int id=0;id<c.pages;++id) {
            if(!pages[id].fast || (!pressure && (chances.empty() || !chances[id].marked))) continue;
            auto fs=f.get(id),ms=m.get(id);
            if(hotM(ms)) {
                if(!chances.empty()) chances[id]={};
                continue;
            }
            bool historical=hotF(id,fs);
            if(!chances.empty()) {
                auto& chance=chances[id];
                if(chance.marked) {
                    if(t-chance.marked<c.second_interval) continue;
                    int expected=chance.saved>>std::min(4,fEpoch-chance.coolingEpoch);
                    if(fs>expected || chance.sampledAgain) {
                        chance={t,fs,fEpoch,false};
                        event("revisit",id,"renewed evidence; second chance extended",true);
                        continue;
                    }
                    victims.push_back(id);
                    continue;
                }
                if(historical) {
                    chance={t,fs,fEpoch,false};
                    ++second;
                    event("second_chance",id,"historical frequency high; momentum low");
                    continue;
                }
            } else if(historical && !hybrid) continue;
            victims.push_back(id);
        }
        size_t victim=0;
        // Standalone demotions require a vacant slow frame. At full occupancy
        // the same victim list is used for coordinated swaps.
        while(pressure && c.fast-occupied<c.demote && victim<victims.size()
              && c.pages-occupied<c.slow && ready()) {
            int id=victims[victim++];
            transfer(-1,id);
            markMove(id,false,!chances.empty() && chances[id].marked ?
                     "second chance expired":"cold under watermark pressure");
        }
        for(int id:candidates) {
            if(pages[id].fast || !ready()) continue;
            bool hf=hotF(id,f.get(id)), hm=hotM(m.get(id));
            if(!hf && !hm) continue;
            int outgoing=-1;
            if(occupied==c.fast) {
                if(victim==victims.size()) continue;
                outgoing=victims[victim++];
            }
            transfer(id,outgoing);
            if(outgoing>=0) {
                const char* why=!chances.empty() && chances[outgoing].marked ?
                    "second chance expired (swap)":"cold victim (swap)";
                markMove(outgoing,false,why);
            }
            markMove(id,true,hf && hm?"frequency and momentum":hf?"frequency":"momentum");
        }
        for(int id:candidates) queued[id]=0;
        candidates.clear();
    }

    void sample(int id) {
        ++samples;
        if(frequency && samples%c.frequency_period==0) {
            f.cool(); ++fEpoch;
            for(auto& x:refF) x>>=1;
            event("cool",-1,"frequency tracker halved");
        }
        if(momentum && samples%c.momentum_period==0) {
            m.cool();
            for(auto& x:refM) x>>=1;
            event("cool",-1,"momentum tracker halved");
        }
        if(!chances.empty() && chances[id].marked) chances[id].sampledAgain=true;
        int fs=f.add(id), ms=m.add(id);
        if(!refF.empty() && refF[id]<15) ++refF[id];
        if(!refM.empty() && refM[id]<15) ++refM[id];
        if(!queued.empty() && !pages[id].fast && (hotF(id,fs) || hotM(ms))) enqueue(id,ms);
        if(samples%c.batch==0) process();
    }

    void unlink(int id) {
        const auto links=recency[id];
        if(links.previous<0) oldest=links.next;
        else recency[links.previous].next=links.next;
        if(links.next<0) newest=links.previous;
        else recency[links.next].previous=links.previous;
        recency[id]={};
    }

    void appendRecent(int id) {
        recency[id]={newest,-1};
        if(newest<0) oldest=id;
        else recency[newest].next=id;
        newest=id;
    }

    void lruAccess(int id) {
        if(pages[id].fast) {
            unlink(id);
            appendRecent(id);
            return;
        }
        if(!ready()) return;
        int victim=occupied==c.fast?oldest:-1;
        transfer(id,victim);
        if(victim>=0) {
            unlink(victim);
            markMove(victim,false,"least recently used (swap)");
        }
        markMove(id,true,"LRU access");
        appendRecent(id);
    }

    void frame(const Workload& work) {
        int span=t-previous;
        if(span>0) {
            std::iota(ranking.begin(),ranking.end(),0);
            auto before=[&](int a,int b){return window[a]!=window[b]?window[a]>window[b]:a<b;};
            std::partial_sort(ranking.begin(),ranking.begin()+std::min(c.fast,int(ranking.size())),ranking.end(),before);
        }
        int observed=0,correct=0;
        if(span) for(int i=0;i<std::min(c.fast,int(ranking.size())) && window[ranking[i]]>0;++i) {
            ++observed;
            correct+=pages[ranking[i]].fast;
        }
        for(int id=0;id<c.pages && approximate;++id) {
            int df=f.get(id,false)-refF[id],dm=m.get(id,false)-refM[id];
            badF+=df!=0; badM+=dm!=0;
            errorF+=std::abs(df); errorM+=std::abs(dm);
            ++compared;
        }
        if(!firstFrame) out<<',';
        firstFrame=false;
        finalPlacement=observed?double(correct)/observed:0;
        double ratio=span?double(windowHits)/span:0;
        double coverage=work.phaseB.empty()?0:double(phasePlaced)/work.phaseB.size();
        out<<"{\"at\":"<<t<<",\"clock_ns\":"<<clock<<",\"hit_ratio\":"<<ratio
           <<",\"latency_ns\":"<<(span?c.slow_ns-(c.slow_ns-c.fast_ns)*ratio:0)
           <<",\"fast\":"<<occupied<<",\"slow\":"<<c.pages-occupied
           <<",\"promotions\":"<<promotions<<",\"demotions\":"<<demotions
           <<",\"placement\":"<<finalPlacement
           <<",\"phase_coverage\":"<<coverage<<",\"threshold\":"<<threshold
           <<",\"pages\":[";
        bool first=true;
        for(int id:view) {
            if(!first) out<<',';
            first=false;
            auto& p=pages[id];
            auto fs=f.get(id,false),ms=m.get(id,false);
            out<<'['<<id<<','<<p.fast<<','<<fs<<','<<ms<<','
               <<(!chances.empty() && chances[id].marked)<<','<<p.migration<<','
               <<(hotF(id,fs)||hotM(ms))<<']';
        }
        out<<"],\"following\":[";
        previous=t;
        windowHits=0;
        std::fill(window.begin(),window.end(),0);
        firstEvent=true;
        logBudget=0;
    }

public:
    Simulator(const Config& config,std::ostream& stream)
        : c(config),lru(c.algorithm=="lru"),
          frequency(c.algorithm=="frequency" || c.algorithm=="exact" || c.algorithm=="standard" || c.algorithm=="blocked"),
          momentum(c.algorithm=="momentum" || c.algorithm=="exact" || c.algorithm=="standard" || c.algorithm=="blocked"),
          hybrid(frequency && momentum),approximate(c.algorithm=="standard" || c.algorithm=="blocked"),
          pages(c.pages),
          f(c.pages,fSlots(),c.hashes,frequency,approximate,c.algorithm=="blocked"),
          m(c.pages,std::max<size_t>(c.momentum_min,(fSlots()+127)/128),c.hashes,momentum,approximate,c.algorithm=="blocked"),
          chances(hybrid && c.second_chance?c.pages:0),
          queued(frequency || momentum?c.pages:0),recency(lru?c.pages:0),
          window(c.pages),ranking(c.pages),refF(approximate?c.pages:0),refM(approximate?c.pages:0),
          inPhaseB(c.pages),out(stream) {
        int stride=std::max(1,c.pages/48);
        for(int id=0;id<c.pages;id+=stride) view.push_back(id);
        occupied=std::min(c.fast,c.pages);
        for(int id=0;id<occupied;++id) {
            pages[id].fast=true;
            if(lru) appendRecent(id);
        }
    }

    size_t fSlots() const {return c.counters?size_t(c.counters):Bloom::sized(c.fast,c.hashes,c.error);}

    void run(const Workload& work) {
        using namespace std::chrono;
        auto started=steady_clock::now();
        for(int id:work.phaseB) {
            inPhaseB[id]=1;
            phasePlaced+=pages[id].fast;
        }
        if(!work.phaseB.empty()) {
            for(size_t i=0;i<std::min<size_t>(12,work.phaseB.size());++i) view.push_back(work.phaseB[i]);
            std::sort(view.begin(),view.end());
            view.erase(std::unique(view.begin(),view.end()),view.end());
        }
        out<<std::setprecision(9)<<"{\"algorithm\":\""<<c.algorithm<<"\",\"shift\":"
           <<(work.phaseB.empty()?0:c.shift)<<",\"frames\":[";
        frame(work);
        int count=int(work.trace.size()), interval=std::max(1,(count+159)/160);
        for(const auto& access:work.trace) {
            ++t;
            int id=access.page;
            fingerprint=hash64(fingerprint^hash64(id)^access.time);
            clock+=access.time-lastInput;
            lastInput=access.time;
            if(!work.phaseB.empty() && t==c.shift+1) event("shift",-1,"hot-set distribution changed");
            bool fast=pages[id].fast;
            auto latency=fast?c.fast_ns:c.slow_ns;
            hits+=fast; windowHits+=fast; service+=latency; clock+=latency;
            ++window[id];
            if(lru) lruAccess(id);
            else if((frequency||momentum) && (t-1)%c.sample==0) {
                event("sample",id,fast?"sampled access in fast tier":"sampled access in slow tier",true);
                sample(id);
            }
            if(t==count && !candidates.empty()) process();
            if(!work.phaseB.empty() && t>c.shift && adaptation<0 &&
               phasePlaced*5>=int(work.phaseB.size())*4) adaptation=t-c.shift;
            if(t%interval==0 || t==count || (!work.phaseB.empty() && t==c.shift)) {
                out<<"]}";
                frame(work);
            }
        }
        out<<"]}],\"metrics\":{";
        auto ns=duration_cast<nanoseconds>(steady_clock::now()-started).count();
        double middle=hits*2==t ? (c.fast_ns+c.slow_ns)/2.0 : hits*2>t?c.fast_ns:c.slow_ns;
        size_t queueBytes=queued.capacity()+candidates.capacity()*sizeof(int);
        size_t secondBytes=chances.capacity()*sizeof(Chance);
        size_t otherBytes=victims.capacity()*sizeof(int)+recency.capacity()*sizeof(Links)+pages.capacity()*sizeof(Page);
        out<<"\"accesses\":"<<t<<",\"fast_accesses\":"<<hits<<",\"slow_accesses\":"<<t-hits
           <<",\"hit_ratio\":"<<double(hits)/t<<",\"slow_ratio\":"<<double(t-hits)/t
           <<",\"average_ns\":"<<double(service)/t<<",\"median_ns\":"<<middle
           <<",\"access_cost_ns\":"<<service<<",\"migration_cost_ns\":"<<migration
           <<",\"service_cost_ns\":"<<service+migration<<",\"promotions\":"<<promotions
           <<",\"demotions\":"<<demotions<<",\"second_chance_events\":"<<second
           <<",\"fast_occupancy\":"<<occupied<<",\"slow_occupancy\":"<<c.pages-occupied
           <<",\"hot_page_placement_accuracy\":"<<finalPlacement
           <<",\"phase_coverage\":"<<(work.phaseB.empty()?0.:double(phasePlaced)/work.phaseB.size())
           <<",\"adaptation_accesses\":";
        if(adaptation<0) out<<"null"; else out<<adaptation;
        out<<",\"frequency_bytes\":"<<f.bytes()<<",\"momentum_bytes\":"<<m.bytes()
           <<",\"frequency_counters\":"<<f.slots()<<",\"momentum_counters\":"<<m.slots()
           <<",\"queue_bytes\":"<<queueBytes<<",\"second_chance_bytes\":"<<secondBytes
           <<",\"management_bytes\":"<<otherBytes
           <<",\"policy_bytes\":"<<f.bytes()+m.bytes()+queueBytes+secondBytes+otherBytes
           <<",\"frequency_error_rate\":"<<(compared?double(badF)/compared:0)
           <<",\"momentum_error_rate\":"<<(compared?double(badM)/compared:0)
           <<",\"frequency_mae\":"<<(compared?double(errorF)/compared:0)
           <<",\"momentum_mae\":"<<(compared?double(errorM)/compared:0)
           <<",\"reference_observations\":"<<compared
           <<",\"metadata_lines\":"<<f.lines()+m.lines()
           <<",\"execution_ms\":"<<double(ns)/1000000
           <<",\"trace_fingerprint\":\""<<std::hex<<fingerprint<<std::dec<<"\"}}\n";
    }
};

