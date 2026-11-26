#pragma once
#include <fstream>
#include <numeric>
#include <random>
#include <sstream>
#include <stdexcept>
#include <string>

struct Access { int page; uint64_t time; };
struct Workload {
    std::vector<Access> trace;
    std::vector<int> phaseB;
};

inline uint64_t decimal(const std::string& value, int base=10) {
    if (value.empty() || value[0]=='-' || value[0]=='+' || value[0]==' ')
        throw std::runtime_error("Expected a nonnegative integer");
    size_t used=0;
    auto n=std::stoull(value,&used,base);
    if(used!=value.size()) throw std::runtime_error("Invalid numeric field");
    return n;
}

inline Workload makeWorkload(int pages, int accesses, unsigned seed,
                             int shift, double skew, const std::string& type,
                             const std::string& path, int pageSize) {
    Workload result;
    result.trace.reserve(accesses);
    if (type=="trace") {
        std::ifstream file(path);
        std::string line;
        if (!std::getline(file,line)) throw std::runtime_error("Trace CSV is empty or unavailable");
        if (!line.empty() && line.back()=='\r') line.pop_back();
        bool address=line=="address" || line=="address,timestamp";
        bool timed=line=="address,timestamp" || line=="page_id,timestamp";
        if (!address && line!="page_id" && !timed) throw std::runtime_error("Invalid trace header");
        uint64_t last=0;
        while(std::getline(file,line)) {
            if (!line.empty() && line.back()=='\r') line.pop_back();
            if(line.empty()) continue;
            if(line.size()>100 || int(result.trace.size())>=accesses)
                throw std::runtime_error("Trace exceeds configured access limit");
            auto comma=line.find(',');
            if(timed!=(comma!=std::string::npos)) throw std::runtime_error("Invalid trace columns");
            auto field=line.substr(0,comma);
            auto page=decimal(field, address && field.size()>2 && field.substr(0,2)=="0x" ? 16 : 10);
            if(address) page/=pageSize;
            auto time=timed ? decimal(line.substr(comma+1)) : last+1;
            if(page>=uint64_t(pages) || time<last || time>1000000000000ULL)
                throw std::runtime_error("Page or timestamp out of range");
            result.trace.push_back({int(page),time});
            last=time;
        }
        if(result.trace.empty()) throw std::runtime_error("Trace has no accesses");
        return result;
    }
    std::mt19937 rng(seed);
    auto choose=[&](size_t size){return size_t(rng())%size;};
    std::vector<int> ids(pages);
    std::iota(ids.begin(),ids.end(),0);
    for (size_t i=ids.size();i>1;--i) std::swap(ids[i-1],ids[choose(i)]);
    int hot=std::max(1,pages/10);
    int replaced=(hot*2+2)/3;
    std::vector<int> a(ids.begin(),ids.begin()+hot);
    result.phaseB.resize(hot);
    for(int i=0;i<hot;++i) result.phaseB[i]=i<replaced?ids[hot+i]:a[i];
    if(type!="dynamic") result.phaseB.clear();
    std::vector<double> cumulative;
    double sum=0;
    if(type=="zipf") for(int i=1;i<=pages;++i) {
        sum+=std::pow(i,-skew);
        cumulative.push_back(sum);
    }
    for(int i=0;i<accesses;++i) {
        int page=int(choose(pages));
        if(type=="sequential") page=i%pages;
        else if(type=="zipf"){
            double rank=double(rng())/4294967296.0*sum;
            page=ids[std::lower_bound(cumulative.begin(),cumulative.end(),rank)-cumulative.begin()];
        } else if((type=="static" || type=="dynamic") && choose(100)<90) {
            const auto& active=type=="dynamic" && i>=shift ? result.phaseB : a;
            page=active[choose(active.size())];
        } else if(type=="bursty" && choose(100)<90) {
            page=ids[(size_t(i/250)*hot+choose(hot))%pages];
        }
        result.trace.push_back({page,uint64_t(i+1)});
    }
    return result;
}

