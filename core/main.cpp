#include "simulator.hpp"
#include <cassert>
#include <map>

static int integer(const std::string& s,int low,int high) {
    auto n=decimal(s);
    if(n<uint64_t(low) || n>uint64_t(high)) throw std::runtime_error("Integer out of range: "+s);
    return int(n);
}
static double real(const std::string& s,double low,double high) {
    size_t used=0;
    double n=std::stod(s,&used);
    if(used!=s.size() || !std::isfinite(n) || n<low || n>high)
        throw std::runtime_error("Decimal out of range: "+s);
    return n;
}
static bool oneOf(const std::string& s,std::initializer_list<const char*> values) {
    return std::find(values.begin(),values.end(),s)!=values.end();
}

static Config parse(const std::vector<std::string>& args) {
    Config c;
    std::map<std::string,std::tuple<int*,int,int>> integers={
        {"pages",{&c.pages,2,50000}},{"fast",{&c.fast,1,50000}},{"slow",{&c.slow,1,100000}},
        {"accesses",{&c.accesses,1,250000}},{"page_size",{&c.page_size,1,2097152}},
        {"fast_ns",{&c.fast_ns,1,10000000}},{"slow_ns",{&c.slow_ns,1,10000000}},
        {"migration_ns",{&c.migration_ns,0,10000000}},{"bandwidth",{&c.bandwidth,0,10000000}},
        {"sample",{&c.sample,1,250000}},{"batch",{&c.batch,1,250000}},
        {"frequency_period",{&c.frequency_period,1,10000000}},{"momentum_period",{&c.momentum_period,1,10000000}},
        {"momentum_threshold",{&c.momentum_threshold,1,15}},{"second_interval",{&c.second_interval,1,10000000}},
        {"second_chance",{&c.second_chance,0,1}},{"promo",{&c.promo,0,50000}},
        {"demote",{&c.demote,0,50000}},{"shift",{&c.shift,0,250000}},{"hashes",{&c.hashes,1,8}},
        {"counters",{&c.counters,0,4000000}},{"momentum_min",{&c.momentum_min,1,4000000}}
    };
    bool hasSlow=false,hasShift=false,hasDemote=false,hasFreqPeriod=false,hasMomPeriod=false;
    for(size_t i=0;i<args.size();i+=2) {
        if(i+1>=args.size()) throw std::runtime_error("Expected --option value");
        std::string key=args[i],value=args[i+1];
        if(key.substr(0,2)!="--") throw std::runtime_error("Expected --option");
        key.erase(0,2);
        if(integers.count(key)) {
            auto [field,low,high]=integers.at(key);
            *field=integer(value,low,high);
            hasSlow|=key=="slow"; hasShift|=key=="shift"; hasDemote|=key=="demote";
            hasFreqPeriod|=key=="frequency_period"; hasMomPeriod|=key=="momentum_period";
        } else if(key=="seed") {
            auto seed=decimal(value);
            if(seed>4294967295ULL) throw std::runtime_error("Seed out of range");
            c.seed=unsigned(seed);
        } else if(key=="error") c.error=real(value,.000001,.5);
        else if(key=="skew") c.skew=real(value,0,4);
        else if(key=="workload") c.workload=value;
        else if(key=="algorithm") c.algorithm=value;
        else if(key=="trace") c.trace=value;
        else throw std::runtime_error("Unknown option: "+key);
    }
    if(!hasSlow) c.slow=std::max(1,c.pages-c.fast);
    if(!hasShift) c.shift=c.accesses/2;
    if(!hasDemote) c.demote=std::min(c.demote,c.fast);
    if(!hasFreqPeriod) c.frequency_period=std::max(100,c.accesses/5);
    if(!hasMomPeriod) c.momentum_period=std::max(20,c.accesses/125);
    if(c.frequency_period<c.momentum_period) c.frequency_period=c.momentum_period;
    if(c.fast>c.pages || c.fast+c.slow<c.pages || c.demote<c.promo ||
       c.demote>c.fast || c.fast_ns>c.slow_ns ||
       c.frequency_period<c.momentum_period ||
       (c.workload=="dynamic" && (c.shift<1 || c.shift>=c.accesses)) ||
       !oneOf(c.workload,{"uniform","zipf","static","dynamic","sequential","bursty","trace"}) ||
       !oneOf(c.algorithm,{"static","lru","frequency","momentum","exact","standard","blocked"}) ||
       (c.trace.empty() && c.workload=="trace") ||
       (!c.counters && Bloom::sized(c.fast,c.hashes,c.error)>4000000))
        throw std::runtime_error("Inconsistent capacities, bounds, periods, shift, or policy/workload name");
    return c;
}

// The HTTP adapter sends a flat JSON object containing numeric fields and
// ASCII enum strings. Normalize it to the same fields as the terminal CLI.
static std::vector<std::string> jsonArguments(std::istream& input) {
    std::string document;
    char ch;
    while(input.get(ch)) {
        if(document.size()>=4096) throw std::runtime_error("Configuration exceeds 4096 bytes");
        document+=ch;
    }
    std::istringstream json(document);
    auto peek=[&](){json>>std::ws;return json.peek();};
    auto expect=[&](char token){
        if(peek()!=token) throw std::runtime_error("Invalid JSON configuration");
        json.get();
    };
    auto string=[&](){
        expect('"');
        std::string result;
        for(char c;json.get(c);) {
            if(c=='"') return result;
            // Configuration field names and enum strings need no escapes.
            if((c<'a' || c>'z') && c!='_')
                throw std::runtime_error("Invalid JSON configuration string");
            result+=c;
        }
        throw std::runtime_error("Unterminated configuration string");
    };
    std::vector<std::string> args;
    expect('{');
    if(peek()!='}') for(;;) {
        auto key=string();
        if(key=="trace") throw std::runtime_error("Trace path must be supplied separately");
        auto flag="--"+key;
        for(size_t i=0;i<args.size();i+=2)
            if(args[i]==flag) throw std::runtime_error("Duplicate configuration field");
        expect(':');
        std::string value;
        if(peek()=='"') value=string();
        else {
            for(int c=json.peek();c!=EOF && std::string("0123456789.eE+-").find(char(c))!=std::string::npos;c=json.peek())
                value+=char(json.get());
            if(value.empty()) throw std::runtime_error("Expected numeric configuration value");
        }
        args.push_back(flag);
        args.push_back(value);
        if(peek()=='}') break;
        expect(',');
    }
    expect('}');
    if(peek()!=EOF) throw std::runtime_error("Unexpected trailing JSON data");
    return args;
}

static void bloomDemo(int argc,char** argv) {
    if(argc!=6) throw std::runtime_error("Usage: --bloom standard|blocked PAGE INCREMENTS COOLINGS");
    std::string type=argv[2];
    if(!oneOf(type,{"standard","blocked"})) throw std::runtime_error("Invalid filter type");
    auto id=decimal(argv[3]);
    int n=integer(argv[4],0,50), periods=integer(argv[5],0,8);
    Bloom filter(512,4,type=="blocked");
    auto slots=filter.positions(id);
    std::cout<<"{\"positions\":["<<slots[0]<<','<<slots[1]<<','<<slots[2]<<','<<slots[3]
             <<"],\"bytes\":"<<filter.bytes()<<",\"steps\":[";
    auto step=[&](const char* name){
        std::cout<<"{\"operation\":\""<<name<<"\",\"get\":"<<filter.operation(id,false)
                 <<",\"counters\":["<<filter.read(slots[0])<<','<<filter.read(slots[1])
                 <<','<<filter.read(slots[2])<<','<<filter.read(slots[3])<<"]}";
    };
    step("initial");
    for(int i=0;i<n;++i){filter.operation(id,true);std::cout<<',';step("increment");}
    for(int i=0;i<periods;++i){filter.cool();std::cout<<',';step("cool");}
    std::cout<<"],\"metadata_lines\":"<<filter.lines<<"}\n";
}

int main(int argc,char** argv) {
    try {
        if(argc>1 && std::string(argv[1])=="--bloom") {
            bloomDemo(argc,argv);
            return 0;
        }
        if(argc>1 && std::string(argv[1])=="--help") {
            std::cout<<"HybridTier simulator: pass --field value pairs, e.g. --algorithm blocked --pages 200 --fast 40 --accesses 3000. See README.md.\n";
            return 0;
        }
        std::vector<std::string> args;
        if(argc>1 && std::string(argv[1])=="--json") {
            args=jsonArguments(std::cin);
            if(argc==4 && std::string(argv[2])=="--trace") {
                args.push_back(argv[2]);
                args.push_back(argv[3]);
            } else if(argc!=2) throw std::runtime_error("Usage: --json [--trace PATH]");
        } else args.assign(argv+1,argv+argc);
        auto config=parse(args);
        auto work=makeWorkload(config.pages,config.accesses,config.seed,config.shift,
                               config.skew,config.workload,config.trace,config.page_size);
        Simulator engine(config,std::cout);
        engine.run(work);
    } catch(const std::exception& error) {
        std::cerr<<error.what()<<'\n';
        return 2;
    }
}

