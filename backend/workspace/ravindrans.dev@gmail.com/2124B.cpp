#include <bits/stdc++.h>
using namespace std;

int main() {
    int t;
    cin>>t;
    while(t--){
        int n;
        cin>>n;
        vector<long long>a(n);
        for (int i=0;i<n;i++){
            cin>>a[i];
        }
        int c=0;
        long long sum=0;
        sum+=a[0];
        if (sum==0){
            c++;
        }
        for (int i=1;i<n;i++){
            sum+=a[i];
            for (int j=0;j<=i;j++){
                if (a[j]==sum-a[j]){
                    c++;
                }
            }
        }
        cout<<c<<endl;
    }
    return 0;
}